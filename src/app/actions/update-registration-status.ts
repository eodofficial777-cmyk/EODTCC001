
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';

export async function updateRegistrationStatus(isOpen: boolean): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const registrationRef = db.collection('globals').doc('registration');
    await registrationRef.set({ isOpen });
    
    revalidatePath('/dashboard/admin/history');
    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update registration status with Admin SDK:', error);
    return { success: false, error: error.message || '更新註冊狀態失敗。' };
  }
}
