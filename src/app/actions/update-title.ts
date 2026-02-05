
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { Title } from '@/lib/types';
import { revalidatePath, revalidateTag } from 'next/cache';

export async function updateTitle(payload: Partial<Title> & { _delete?: boolean }): Promise<{ success?: boolean; error?: string }> {
  const { id, _delete, ...data } = payload;
  
  if (!id) {
    return { error: '缺少稱號 ID' };
  }

  try {
    const db = getAdminDb();
    const docRef = db.collection('titles').doc(id);
    
    if (_delete) {
        await docRef.delete();
    } else {
        const updateData: { [key: string]: any } = { ...data };

        if (updateData.isManual) {
            updateData.unlockCondition = FieldValue.delete();
        }

        await docRef.set(updateData, { merge: true });
    }

    revalidateTag('game-metadata');
    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error(`Failed to update title ${id} with Admin SDK:`, error);
    return { error: error.message || '更新稱號失敗。' };
  }
}
