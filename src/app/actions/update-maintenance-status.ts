
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';

export async function updateMaintenanceStatus(isMaintenance: boolean): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const maintenanceRef = db.collection('globals').doc('maintenance');
    await maintenanceRef.set({ isMaintenance });

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update maintenance status with Admin SDK:', error);
    return { success: false, error: error.message || '更新維護狀態失敗。' };
  }
}
