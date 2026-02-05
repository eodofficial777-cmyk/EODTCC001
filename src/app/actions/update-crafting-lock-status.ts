'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';

export async function updateCraftingLockStatus(isLocked: boolean, reason: string): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const craftingLockRef = db.collection('system_settings').doc('general');
    await craftingLockRef.set({ isCraftingLocked: isLocked, craftingLockReason: reason }, { merge: true });

    // Revalidate pages that might be affected
    revalidatePath('/dashboard/crafting');
    revalidatePath('/dashboard/admin/history');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update crafting lock status with Admin SDK:', error);
    return { success: false, error: '更新合成鎖定狀態失敗。' };
  }
}

    