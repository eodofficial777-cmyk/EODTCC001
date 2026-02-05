
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { CraftRecipe } from '@/lib/types';
import { revalidatePath, revalidateTag } from 'next/cache';

export async function updateCraftRecipe(payload: Partial<CraftRecipe> & { _delete?: boolean }): Promise<{ success?: boolean; error?: string }> {
  const { id, _delete, ...data } = payload;
  
  if (!id) {
    return { error: '缺少配方 ID' };
  }

  try {
    const db = getAdminDb();
    const docRef = db.collection('craftRecipes').doc(id);
    
    if (_delete) {
        await docRef.delete();
    } else {
        await docRef.set(data, { merge: true });
    }

    revalidateTag('game-metadata');
    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error(`Failed to update recipe ${id} with Admin SDK:`, error);
    return { error: error.message || '更新配方失敗。' };
  }
}
