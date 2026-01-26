
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task } from '@/lib/types';
import { DocumentSnapshot } from 'firebase-admin/firestore';
import { getGameData } from './get-game-data';

export interface TaskFilter {
    category?: string;
    factionId?: string;
}

export interface GetTasksPayload {
    filters?: TaskFilter;
    limit?: number;
    lastVisibleId?: string | null;
}

// This function now uses the cached game data instead of querying Firestore directly.
async function getTaskTypeIdsForCategory(category: string): Promise<string[]> {
    if (!category) return [];
    
    // Call the cached server action. This will hit the cache and not the database.
    const { data: gameData, error } = await getGameData();

    if (error || !gameData) {
        console.error('Failed to get game data for category filter', error);
        return [];
    }

    // Filter the already-fetched task types in memory.
    return gameData.taskTypes
        .filter(taskType => taskType.category === category)
        .map(taskType => taskType.id);
}


export async function getTasks(payload: GetTasksPayload) {
  const { filters = {}, limit: queryLimit = 20, lastVisibleId = null } = payload;

  try {
    const db = getAdminDb();
    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks');

    // Apply category filter if provided
    if (filters.category) {
        const taskTypeIds = await getTaskTypeIdsForCategory(filters.category);
        if (taskTypeIds.length > 0) {
            tasksQuery = tasksQuery.where('taskTypeId', 'in', taskTypeIds);
        } else {
            // If a category is selected but no task types match, return no results.
            return { tasks: [], lastDocId: null };
        }
    }
    
    // Apply faction filter if provided
    if (filters.factionId) {
        tasksQuery = tasksQuery.where('userFactionId', '==', filters.factionId);
    }
    
    // Apply default ordering
    tasksQuery = tasksQuery.orderBy('submissionDate', 'desc');

    // Select only necessary fields
    tasksQuery = tasksQuery.select(
        'title',
        'taskTypeId',
        'userName',
        'userFactionId',
        'submissionDate',
        'submissionUrl',
        'status'
    );


    // Apply cursor for pagination
    if (lastVisibleId) {
        const lastVisibleDoc = await db.collection('tasks').doc(lastVisibleId).get();
        if (lastVisibleDoc.exists) {
            tasksQuery = tasksQuery.startAfter(lastVisibleDoc);
        }
    }
    
    // Apply limit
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
      } as Task;
    });

    const lastDoc = tasksSnapshot.docs[tasksSnapshot.docs.length - 1];
    const lastDocId = lastDoc ? lastDoc.id : null;

    return { tasks, lastDocId };
  } catch (error: any) {
    console.error('Error fetching tasks with Admin SDK:', error);
    return { error: `無法獲取任務列表：${error.message}` };
  }
}
