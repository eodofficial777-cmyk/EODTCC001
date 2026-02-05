
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { TaskType } from '@/lib/types';
import { revalidatePath, revalidateTag } from 'next/cache';

// We add a `_delete` property to the payload to handle deletion
export async function updateTaskType(payload: Partial<TaskType> & { id: string; _delete?: boolean }): Promise<{ success?: boolean; error?: string }> {
  const { id, _delete, ...data } = payload;
  
  if (!id) {
    return { error: '缺少任務類型 ID' };
  }

  try {
    const db = getAdminDb();
    const docRef = db.collection('taskTypes').doc(id);
    
    if (_delete) {
        await docRef.delete();
    } else {
        await docRef.set(data, { merge: true });
    }

    // Revalidate the data cache used by getGameData
    revalidateTag('game-metadata');

    // Revalidate the page cache for the admin dashboard
    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error(`Failed to update task type ${id} with Admin SDK:`, error);
    return { error: error.message || '更新任務類型失敗。' };
  }
}
