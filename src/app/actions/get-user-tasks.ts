
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';

export async function getUserTasks(userId: string) {
  if (!userId) {
    return { error: '缺少使用者 ID。' };
  }

  try {
    const db = getAdminDb();
    
    const tasksSnapshot = await db.collection('tasks')
        .where('userId', '==', userId)
        .orderBy('submissionDate', 'desc')
        .limit(20)
        .get();

    if (tasksSnapshot.empty) {
      return { tasks: [] };
    }

    const tasks = tasksSnapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        submissionDate: data.submissionDate?.toDate ? data.submissionDate.toDate().toISOString() : null,
        revokedAt: data.revokedAt?.toDate ? data.revokedAt.toDate().toISOString() : null,
      };
    });
    
    return { tasks };
  } catch (error: any) {
    console.error(`Error fetching tasks for user ${'\'\'\''}userId} with Admin SDK:`, error.message);
    // Log the full error to see the index creation link
    console.error("Full error object:", error);
    return { error: `無法獲取使用者任務列表：${'\'\'\''}error.message}` };
  }
}
