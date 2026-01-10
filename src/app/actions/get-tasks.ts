
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task } from '@/lib/types';

export interface TaskFilter {
    category?: string;
    factionId?: string;
}

export async function getTasks(filters: TaskFilter = {}) {
  try {
    const db = getAdminDb();

    // The base query is on the 'tasks' collection
    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks');

    // Apply category filter if provided
    if (filters.category) {
        const taskTypeIds = await getTaskTypeIdsForCategory(filters.category);
        if (taskTypeIds.length > 0) {
            tasksQuery = tasksQuery.where('taskTypeId', 'in', taskTypeIds);
        } else {
            // If no task types match the category, return empty results immediately.
            return { tasks: [] };
        }
    }
    
    // Apply faction filter if provided
    if (filters.factionId) {
        tasksQuery = tasksQuery.where('userFactionId', '==', filters.factionId);
    }
    
    // Apply default ordering and limit
    tasksQuery = tasksQuery.orderBy('submissionDate', 'desc').limit(50);
    
    const tasksSnapshot = await tasksQuery.get();

    if (tasksSnapshot.empty) {
      return { tasks: [] };
    }

    const tasks = tasksSnapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        submissionDate: data.submissionDate?.toDate ? data.submissionDate.toDate().toISOString() : null,
      } as Task;
    });

    return { tasks };
  } catch (error: any) {
    console.error('Error fetching tasks with Admin SDK:', error);
    return { error: `無法獲取任務列表：${error.message}` };
  }
}

async function getTaskTypeIdsForCategory(category: string): Promise<string[]> {
    if (!category) return [];
    
    const db = getAdminDb();
    const q = db.collection('taskTypes').where('category', '==', category);
    const snapshot = await q.get();
    
    if (snapshot.empty) return [];
    
    return snapshot.docs.map(doc => doc.id);
}
