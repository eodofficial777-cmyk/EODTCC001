'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task } from '@/lib/types';

export async function getUserTasks(userId: string) {
  if (!userId) {
    return { error: '缺少使用者 ID。' };
  }

  try {
    const db = getAdminDb();
    
    // 移除 .orderBy() 以避免需要複合索引
    const tasksSnapshot = await db.collection('tasks')
        .where('userId', '==', userId)
        .get();

    if (tasksSnapshot.empty) {
      return { tasks: [] };
    }

    const allUserTasks = tasksSnapshot.docs.map((doc) => {
      const data = doc.data();
      // 保留 date 物件用於排序
      return {
        ...data,
        id: doc.id,
        submissionDateObj: data.submissionDate?.toDate ? data.submissionDate.toDate() : new Date(0),
        submissionDate: data.submissionDate?.toDate ? data.submissionDate.toDate().toISOString() : null,
        revokedAt: data.revokedAt?.toDate ? data.revokedAt.toDate().toISOString() : null,
      };
    });
    
    // 在 Server-side 進行排序
    allUserTasks.sort((a, b) => b.submissionDateObj.getTime() - a.submissionDateObj.getTime());

    // 只取回最近的 20 筆
    const recentTasks = allUserTasks.slice(0, 20);
    
    return { tasks: recentTasks as Task[] };
    
  } catch (error: any) {
    console.error(`Error fetching tasks for user ${userId} with Admin SDK:`, error.message);
    // Log the full error to see the index creation link
    console.error("Full error object:", error);
    return { error: `無法獲取使用者任務列表：${error.message}` };
  }
}
