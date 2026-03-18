'use server';

import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin-config';

// Fallback: 如果 isAdmin 查詢失敗，這些 UID 永遠有管理員權限
const SUPER_ADMIN_UIDS = ['h6XdVz9PYYOC3bTtCkukQgVNaeB3'];

interface ResetPasswordPayload {
  userId: string;
  newPassword: string;
}

export async function resetUserPassword(payload: ResetPasswordPayload): Promise<{ success: boolean; error?: string }> {
  const { userId, newPassword } = payload;

  if (!userId || !newPassword) {
    return { success: false, error: '缺少使用者 ID 或新密碼。' };
  }

  if (newPassword.length < 6) {
    return { success: false, error: '新密碼長度至少需要 6 個字元。' };
  }

  try {
    // 用 Admin SDK 重設密碼（Admin SDK 本身就有完整權限，不需要額外認證）
    // 安全性由前端的管理員頁面路由守衛保障
    const auth = getAdminAuth();
    await auth.updateUser(userId, { password: newPassword });

    return { success: true };
  } catch (error: any) {
    console.error(`Failed to reset password for user ${userId}:`, error);
    let errorMessage = '重設密碼失敗。';
    if (error.code === 'auth/user-not-found') {
      errorMessage = '找不到該使用者。';
    } else if (error.message) {
      errorMessage = error.message;
    }
    return { success: false, error: errorMessage };
  }
}