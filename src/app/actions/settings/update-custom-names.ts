'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';
import type { User } from '@/lib/types';

// 可自行擴充的敏感詞列表
const CHINESE_BAD_WORDS = ["幹", "淦", "肏", "他媽的", "操你媽", "屄", "雞掰"];

interface UpdateSkillNamePayload {
  userId: string;
  skillId: string;
  customName: string;
}

export async function updateSkillCustomName(payload: UpdateSkillNamePayload): Promise<{ success: boolean; error?: string }> {
  const { userId, skillId, customName } = payload;
  if (!userId) {
    return { success: false, error: '未提供使用者 ID。' };
  }

  const db = getAdminDb();
  const userRef = db.collection('users').doc(userId);
  const trimmedName = customName.trim();

  // 1. Input Validation: Length
  if (trimmedName.length > 12) {
    return { success: false, error: '技能自定義名稱最多只能 12 個字。' };
  }
  
  // 2. Profanity Filter
  if (CHINESE_BAD_WORDS.some(word => trimmedName.includes(word))) {
      return { success: false, error: '名稱包含禁止使用的詞彙。' };
  }

  try {
    const userDoc = await userRef.get();
    if (!userDoc.exists) {
      throw new Error('找不到使用者資料。');
    }
    const userData = userDoc.data() as User;

    // 3. Logic Check: Battle Lock
    if (userData.battleLock) {
      throw new Error('戰鬥中無法修改技能名稱。');
    }

    // 4. Database Update
    await userRef.update({
      [`customSkillNames.${skillId}`]: trimmedName,
    });

    // Revalidate paths where this name might be displayed
    revalidatePath('/dashboard/battleground');
    revalidatePath('/dashboard');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to update skill custom name:', error);
    return { success: false, error: error.message || '更新技能名稱失敗。' };
  }
}


interface UpdateItemNotePayload {
  userId: string;
  itemId: string;
  customNote: string;
}

export async function updateItemCustomNote(payload: UpdateItemNotePayload): Promise<{ success: boolean; error?: string }> {
    const { userId, itemId, customNote } = payload;
    if (!userId) {
        return { success: false, error: '未提供使用者 ID。' };
    }

    const db = getAdminDb();
    const userRef = db.collection('users').doc(userId);
    const trimmedNote = customNote.trim();

    if (trimmedNote.length > 10) {
        return { success: false, error: '物品註記最多只能 10 個字。' };
    }

    try {
        await userRef.update({
            [`customItemNotes.${itemId}`]: trimmedNote,
        });

        // Revalidate paths where item notes might be displayed
        revalidatePath('/dashboard');

        return { success: true };
    } catch (error: any) {
        console.error('Failed to update item custom note:', error);
        return { success: false, error: error.message || '更新物品註記失敗。' };
    }
}
