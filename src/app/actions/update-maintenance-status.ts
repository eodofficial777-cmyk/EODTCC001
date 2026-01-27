
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';

export async function updateMaintenanceStatus(isMaintenance: boolean): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const maintenanceRef = db.collection('globals').doc('maintenance');
    await maintenanceRef.set({ isMaintenance });

    revalidatePath('/dashboard/admin/history');
    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update maintenance status with Admin SDK:', error);
    return { success: false, error: error.message || '更新維護狀態失敗。' };
  }
}
