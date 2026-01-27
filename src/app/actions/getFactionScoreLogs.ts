'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task } from '@/lib/types';
import { DocumentSnapshot } from 'firebase-admin/firestore';

export interface FactionLog {
    id: string;
    userName: string;
    taskName: string;
    honorPointsAwarded: number;
    submissionDate: string;
}

interface GetLogsPayload {
    factionId: 'yelu' | 'association';
    limit?: number;
    lastVisibleId?: string | null;
}

export async function getFactionScoreLogs(payload: GetLogsPayload): Promise<{ logs: FactionLog[], lastDocId: string | null, error?: string }> {
  const { factionId, limit = 10, lastVisibleId = null } = payload;

  try {
    const db = getAdminDb();

    // 1. Get the start date of the current season
    const seasonDoc = await db.collection('war-seasons').doc('current').get();
    if (!seasonDoc.exists) {
        return { logs: [], lastDocId: null, error: '找不到當前賽季資料。' };
    }
    const seasonData = seasonDoc.data();
    const startDate = seasonData?.startDate;
    
    // To show all contributions, we need to query for both direct faction members and wanderers who contributed.
    // This is difficult with pagination. For now, we will focus on direct members and tasks within the current season.
    // This avoids the complex index and correctly scopes the data.
    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks')
        .where('status', '==', 'approved')
        .where('userFactionId', '==', factionId);

    // 2. Add the date constraint if it exists
    if (startDate) {
        tasksQuery = tasksQuery.where('submissionDate', '>=', startDate);
    }
        
    tasksQuery = tasksQuery.orderBy('submissionDate', 'desc');

    if (lastVisibleId) {
        const lastVisibleDoc = await db.collection('tasks').doc(lastVisibleId).get();
        if (lastVisibleDoc.exists) {
            tasksQuery = tasksQuery.startAfter(lastVisibleDoc);
        }
    }
    
    tasksQuery = tasksQuery.limit(limit);

    const tasksSnapshot = await tasksQuery.get();

    if (tasksSnapshot.empty) {
      return { logs: [], lastDocId: null };
    }
    
    const taskTypeIds = [...new Set(tasksSnapshot.docs.map(doc => doc.data().taskTypeId))];
    const taskTypesMap = new Map<string, string>();
    if (taskTypeIds.length > 0) {
        // Fetch all needed task types in one go
        const taskTypesSnapshot = await db.collection('taskTypes').where('id', 'in', taskTypeIds).get();
        taskTypesSnapshot.forEach(doc => {
            taskTypesMap.set(doc.id, doc.data().name);
        });
    }

    const logs: FactionLog[] = tasksSnapshot.docs.map(doc => {
        const task = doc.data() as Task;
        return {
            id: doc.id,
            userName: task.userName,
            taskName: taskTypesMap.get(task.taskTypeId) || '未知任務',
            honorPointsAwarded: task.honorPointsAwarded,
            submissionDate: task.submissionDate.toDate().toISOString(),
        }
    });

    const lastDoc = tasksSnapshot.docs[tasksSnapshot.docs.length - 1];
    const newLastDocId = logs.length === limit ? lastDoc?.id || null : null;

    return { logs, lastDocId: newLastDocId };

  } catch (error: any) {
    console.error('Error fetching faction score logs:', error);
    if (error.code === 'failed-precondition' && error.message.includes('index')) {
        const urlMatch = error.message.match(/(https?:\/\/[^\s]+)/);
        const indexCreationUrl = urlMatch ? urlMatch[0] : 'your Firebase Console';
        return {
            logs: [],
            lastDocId: null,
            error: `查詢失敗：資料庫缺少複合索引。請點擊以下連結前往 Firebase Console 建立索引：\n${indexCreationUrl}`
        };
    }
    return { logs: [], lastDocId: null, error: `無法獲取貢獻紀錄：${error.message}` };
  }
}
