'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';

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
    if (itemData.raceId && itemData.raceId !== 'all' && itemData.raceId !== userData.raceId) {
      return { error: `此裝備僅限 ${itemData.raceId} 種族使用，您是 ${userData.raceId}` };
    }

    // 3. 檢查戰鬥鎖定狀態 (如果有 BattleId)
    if (battleId) {
      const battleSnap = await db.collection('combatEncounters').doc(battleId).get();
      const battleData = battleSnap.data();

      if (battleData && battleData.status === 'active') {
        const participantRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
        const snapshot = await participantRef.child('isLocked').get();
        
        if (snapshot.exists() && snapshot.val() === true) {
          return { error: '戰鬥行動已鎖定，無法更換裝備！' };
        }
      }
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

    await userDocRef.update({
      equipment: newEquipment
    });

    if (battleId) {
        const battleDocRef = db.collection('combatEncounters').doc(battleId);
        await battleDocRef.set({
            participants: {
                [userId]: {
                    equippedItems: newEquipment,
                }
            }
        }, { merge: true });
    }

    return { success: true, equipment: newEquipment };

  } catch (error: any) {
    console.error('Equip Error:', error);
    return { error: error.message };
  }
}
