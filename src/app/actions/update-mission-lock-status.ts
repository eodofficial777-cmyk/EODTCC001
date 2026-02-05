
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';

export async function updateMissionLockStatus(isLocked: boolean, reason: string): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const missionLockRef = db.collection('system_settings').doc('general');
    await missionLockRef.set({ isMissionSubmissionLocked: isLocked, missionLockReason: reason }, { merge: true });

    // Revalidate pages that might be affected
    revalidatePath('/dashboard/missions');
    revalidatePath('/dashboard/admin/history');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update mission lock status with Admin SDK:', error);
    return { success: false, error: error.message || '更新任務鎖定狀態失敗。' };
  }
}

    