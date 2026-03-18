'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import { revalidatePath } from 'next/cache';

export async function equipItem(userId: string, itemId: string, battleId?: string | null) {
  const db = getAdminDb();
  const rtdb = getAdminRtdb();
  const userRef = db.collection('users').doc(userId);

  try {
    let isActuallyLockedInCurrentBattle = false;
    if (battleId) {
      const participantRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}/isLocked`);
      const snapshot = await participantRef.get();
      if (snapshot.exists() && snapshot.val() === true) {
        isActuallyLockedInCurrentBattle = true;
      }
    }

    await db.runTransaction(async (t) => {
      const userDoc = await t.get(userRef);
      if (!userDoc.exists) throw new Error("User not found");

      const itemRef = db.collection('items').doc(itemId);
      const itemDoc = await t.get(itemRef);

      const userData = userDoc.data()!;
      const firestoreLockId = userData?.battleLock;

      if (battleId) {
        if (isActuallyLockedInCurrentBattle) {
          throw new Error("共鬥期間行動後裝備已鎖定，無法更換！");
        }
        // Self-healing: If Firestore has a lock but RTDB says no lock in this battle, clear the old lock.
        if (firestoreLockId && !isActuallyLockedInCurrentBattle) {
          t.update(userRef, { battleLock: FieldValue.delete() });
        }
      } else {
        // Outside of battleground page, if there's any lock, block the action.
        if (firestoreLockId) {
          throw new Error("您的狀態目前處於戰鬥鎖定中，請前往戰場頁面確認或進行一次行動以重置狀態。");
        }
      }

      if (!itemDoc.exists) throw new Error("Item not found");
      const itemData = itemDoc.data()!;

      const currentEquipment = userData?.equipment || [];
      const userInventory = userData?.items || [];

      // Data Sanitization
      const validEquipment = currentEquipment.filter((equippedId: string) =>
        userInventory.includes(equippedId)
      );

      // Race check
      if (itemData.raceId && itemData.raceId !== 'all' && itemData.raceId !== userData.raceId) {
        throw new Error(`此裝備僅限 ${itemData.raceId} 種族使用，您是 ${userData.raceId}`);
      }
      
      // Unequip logic
      if (validEquipment.includes(itemId)) {
        t.update(userRef, {
          equipment: validEquipment.filter((id: string) => id !== itemId)
        });
        return;
      }
      
      // Check if item is in inventory before equipping
      if (!userInventory.includes(itemId)) {
        throw new Error("您的背包裡沒有這件裝備！");
      }

      // Equip new item with auto-replace logic
      if (validEquipment.length >= 2) {
        const newEquip = [validEquipment[1], itemId]; // Replaces the first item
        t.update(userRef, { equipment: newEquip });
      } else {
        t.update(userRef, { equipment: [...validEquipment, itemId] });
      }
    });

    revalidatePath('/dashboard/battleground');
    revalidatePath('/dashboard');
    return { success: true };
  } catch (e: any) {
    console.error('Equip Error:', e);
    return { error: e.message };
  }
}
