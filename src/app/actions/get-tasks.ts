
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task } from '@/lib/types';
import { DocumentSnapshot } from 'firebase-admin/firestore';
import { getGameData } from './get-game-data';
import { unstable_cache as cache } from 'next/cache';

export interface TaskFilter {
    category?: string;
    factionId?: string;
}

export interface GetTasksPayload {
    filters?: TaskFilter;
    limit?: number;
    lastVisibleId?: string | null;
}

async function getTaskTypeIdsForCategory(category: string): Promise<string[]> {
    if (!category) return [];
    
    const { data: gameData, error } = await getGameData();

    if (error || !gameData) {
        console.error('Failed to get game data for category filter', error);
        return [];
    }

    return gameData.taskTypes
        .filter(taskType => taskType.category === category)
        .map(taskType => taskType.id);
}

// Cached function for the initial, unfiltered, non-paginated view
const getCachedInitialTasks = cache(
  async (limit: number) => {
    try {
      const db = getAdminDb();
      const tasksQuery = db.collection('tasks')
        .where('status', '==', 'approved')
        .orderBy('submissionDate', 'desc')
        .select(
            'title',
            'taskTypeId',
            'userName',
            'userFactionId',
            'submissionDate',
            'submissionUrl',
            'status'
        )
        .limit(limit);

      const tasksSnapshot = await tasksQuery.get();

      if (tasksSnapshot.empty) {
        return { tasks: [], lastDocId: null, error: null };
      }

      const tasks = tasksSnapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          ...data,
          id: doc.id,
          submissionDate: data.submissionDate?.toDate ? data.submissionDate.toDate().toISOString() : null,
          revokedAt: data.revokedAt?.toDate ? data.revokedAt.toDate().toISOString() : null,
          rejectedAt: data.rejectedAt?.toDate ? data.rejectedAt.toDate().toISOString() : null,
        } as Task;
      });

      const lastDoc = tasksSnapshot.docs[tasksSnapshot.docs.length - 1];
      const lastDocId = tasks.length === limit ? lastDoc?.id || null : null;

      return { tasks, lastDocId, error: null };
    } catch (error: any) {
      console.error('Error fetching initial cached tasks:', error);
      if (error.code === 'failed-precondition' || (error.message && error.message.includes('index'))) {
        const urlMatch = error.message.match(/(https?:\/\/[^\s]+)/);
        const indexCreationUrl = urlMatch ? urlMatch[0] : '您的 Firebase 控制台';
        const friendlyError = `查詢失敗：資料庫缺少執行此查詢所需的複合索引。\n\n這通常發生在篩選和排序不同欄位時。請點擊以下連結前往 Firebase Console 自動建立索引，建立過程約需幾分鐘：\n${indexCreationUrl}`;
        return { tasks: [], lastDocId: null, error: friendlyError };
      }
      return { tasks: [], lastDocId: null, error: `無法獲取任務列表：${error.message}` };
    }
  },
  ['initial-tasks'],
  {
    revalidate: 300, // 5 minutes
    tags: ['submitted-tasks'],
  }
);


export async function getTasks(payload: GetTasksPayload) {
  const { filters = {}, limit: queryLimit = 20, lastVisibleId = null } = payload;
  
  const useCache = !lastVisibleId && !filters.category && !filters.factionId;

  if (useCache) {
    return await getCachedInitialTasks(queryLimit);
  }

  // --- Dynamic, non-cached query for filters or pagination ---
  try {
    const db = getAdminDb();
    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks');

    // Only show approved tasks in the public feed
    tasksQuery = tasksQuery.where('status', '==', 'approved');

    if (filters.category) {
        const taskTypeIds = await getTaskTypeIdsForCategory(filters.category);
        if (taskTypeIds.length > 0) {
            tasksQuery = tasksQuery.where('taskTypeId', 'in', taskTypeIds);
        } else {
            return { tasks: [], lastDocId: null };
        }
    }
    
    if (filters.factionId) {
        tasksQuery = tasksQuery.where('userFactionId', '==', filters.factionId);
    }
    
    tasksQuery = tasksQuery.orderBy('submissionDate', 'desc');

    tasksQuery = tasksQuery.select(
        'title',
        'taskTypeId',
        'userName',
        'userFactionId',
        'submissionDate',
        'submissionUrl',
        'status'
    );

    if (lastVisibleId) {
        const lastVisibleDoc = await db.collection('tasks').doc(lastVisibleId).get();
        if (lastVisibleDoc.exists) {
            tasksQuery = tasksQuery.startAfter(lastVisibleDoc);
        }
    }
    
    tasksQuery = tasksQuery.limit(queryLimit);
    
    const tasksSnapshot = await tasksQuery.get();

    if (tasksSnapshot.empty) {
      return { tasks: [], lastDocId: null };
    }

    const tasks = tasksSnapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        submissionDate: data.submissionDate?.toDate ? data.submissionDate.toDate().toISOString() : null,
        revokedAt: data.revokedAt?.toDate ? data.revokedAt.toDate().toISOString() : null,
        rejectedAt: data.rejectedAt?.toDate ? data.rejectedAt.toDate().toISOString() : null,
      } as Task;
    });

    const lastDoc = tasksSnapshot.docs[tasksSnapshot.docs.length - 1];
    const lastDocId = tasks.length === queryLimit ? lastDoc?.id || null : null;

    return { tasks, lastDocId };
  } catch (error: any) {
    console.error('Error fetching tasks with Admin SDK:', error);
    if (error.code === 'failed-precondition' || (error.message && error.message.includes('index'))) {
        const urlMatch = error.message.match(/(https?:\/\/[^\s]+)/);
        const indexCreationUrl = urlMatch ? urlMatch[0] : '您的 Firebase 控制台';
        const friendlyError = `查詢失敗：資料庫缺少執行此查詢所需的複合索引。\n\n這通常發生在篩選和排序不同欄位時。請點擊以下連結前往 Firebase Console 自動建立索引，建立過程約需幾分鐘：\n${indexCreationUrl}`;
        return { error: friendlyError };
    }
    return { error: `無法獲取任務列表：${error.message}` };
  }
}
