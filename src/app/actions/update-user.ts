'use server';

import { getAdminDb, getAdminAuth } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';

interface UserUpdatePayload {
  approved?: boolean;
  factionId?: string;
  raceId?: string;
  titles?: string[];
  avatarUrl?: string;
  characterSheetUrl?: string;
  isAdmin?: boolean;
}

export async function updateUser(userId: string, payload: UserUpdatePayload, skipRevalidate?: boolean) {
  if (!userId) {
    return { error: '缺少使用者ID' };
  }

  try {
    const adminDb = getAdminDb();
    const adminAuth = getAdminAuth();
    
    const updateData: { [key: string]: any } = {};
    
    if (payload.approved !== undefined) updateData.approved = payload.approved;
    if (payload.factionId) updateData.factionId = payload.factionId;
    if (payload.raceId) updateData.raceId = payload.raceId;
    if (payload.titles) updateData.titles = payload.titles;
    if (payload.avatarUrl) updateData.avatarUrl = payload.avatarUrl;
    if (payload.characterSheetUrl) updateData.characterSheetUrl = payload.characterSheetUrl;
    if (payload.isAdmin !== undefined) updateData.isAdmin = payload.isAdmin;
    
    // 如果沒有任何資料要更新，直接返回
    if (Object.keys(updateData).length === 0) {
        return { error: '沒有提供任何更新資料' };
    }

    // 執行更新
    await adminDb.collection('users').doc(userId).update(updateData);
    
    // 如果是設定管理員權限，要同步到 Firebase Auth Custom Claims
    if (payload.isAdmin !== undefined) {
      try {
        await adminAuth.setCustomUserClaims(userId, { isAdmin: payload.isAdmin });
      } catch (authError) {
        console.error("⚠️ Failed to set auth custom claims:", authError);
      }
    }

    if (!skipRevalidate) {
        revalidatePath('/dashboard/admin');
    }

    return { success: true };
    
  } catch (error: any) {
    console.error(`Failed to update user ${userId} with Admin SDK:`, error);
    return { error: error.message || '更新使用者失敗。' };
  }
}
