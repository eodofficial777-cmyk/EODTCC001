'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';

export async function equipItem(userId: string, itemId: string, battleId?: string | null) {
  try {
    const db = getAdminDb();
    const rtdb = getAdminRtdb();

    // 1. 讀取使用者資料 (確認種族)
    const userDocRef = db.collection('users').doc(userId);
    const userSnap = await userDocRef.get();
    if (!userSnap.exists) return { error: '找不到使用者' };
    const userData = userSnap.data()!;

    // 2. 讀取道具資料 (確認種族限制)
    const itemDoc = await db.collection('items').doc(itemId).get();
    if (!itemDoc.exists) return { error: '找不到道具' };
    const itemData = itemDoc.data()!;

    // 🔥【新增】種族檢查邏輯
    // 道具的 raceId 為 'all' 時，代表所有種族通用
    if (itemData.raceId && itemData.raceId !== 'all' && itemData.raceId !== userData.raceId) {
      return { error: `此裝備僅限 ${itemData.raceId} 種族使用，您是 ${userData.raceId}` };
    }

    // 3. 檢查戰鬥鎖定狀態 (如果有 BattleId)
    if (battleId) {
      // 先檢查戰鬥是否正在進行中
      const battleSnap = await db.collection('combatEncounters').doc(battleId).get();
      const battleData = battleSnap.data();

      // 只有在 "active" 狀態才需要去檢查 RTDB 鎖
      if (battleData && battleData.status === 'active') {
        const participantRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
        const snapshot = await participantRef.child('isLocked').get();
        
        // 如果已經鎖定 (代表已經行動過)，則禁止更換
        if (snapshot.exists() && snapshot.val() === true) {
          return { error: '戰鬥行動已鎖定，無法更換裝備！' };
        }
      }
      // 如果是 preparing, ended, 或 closed，則允許更換
    }

    // 4. 執行裝備更換邏輯 (更新 User Firestore)
    const currentEquipment = (userData.equipment || []) as string[];
    let newEquipment = [...currentEquipment];

    if (newEquipment.includes(itemId)) {
      // 卸下
      newEquipment = newEquipment.filter(id => id !== itemId);
    } else {
      // 裝備 (檢查上限 2)
      if (newEquipment.length >= 2) {
        return { error: '最多只能裝備兩件物品' };
      }
      newEquipment.push(itemId);
    }

    // 更新 Firestore (這是 Source of Truth，直到被 Snapshot 之前)
    await userDocRef.update({
      equipment: newEquipment
    });

    revalidatePath('/dashboard/battleground');
    return { success: true, equipment: newEquipment };

  } catch (error: any) {
    console.error('Equip Error:', error);
    return { error: error.message };
  }
}
