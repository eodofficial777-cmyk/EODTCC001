'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue, Transaction, DocumentReference } from 'firebase-admin/firestore';
import type { User, Item, CombatEncounter } from '@/lib/types';


// Helper function to reset a user's equipped items in active battles using ADMIN SDK
async function resetUserEquipmentInActiveBattles(userId: string, baseItemId: string, newItemId: string) {
    const db = getAdminDb();
    const q = db.collection('combatEncounters').where('status', 'in', ['preparing', 'active']);
    const querySnapshot = await q.get();
    
    if (querySnapshot.empty) {
        return;
    }

    const batch = db.batch();

    querySnapshot.forEach(docSnap => {
        const encounter = docSnap.data() as CombatEncounter;
        // Check if the user is a participant and has equipped items
        if (encounter.participants?.[userId]?.equippedItems) {
            const currentEquipped = encounter.participants[userId].equippedItems!;
            
            // Check if the crafted base item is in their battle equipment
            if (currentEquipped.includes(baseItemId)) {
                // Replace the old item with the new one
                const newEquipped = currentEquipped.map(id => id === baseItemId ? newItemId : id);
                
                const battleDocRef = docSnap.ref;
                const fieldPath = `participants.${userId}.equippedItems`;
                batch.update(battleDocRef, { [fieldPath]: newEquipped });
            }
        }
    });

    await batch.commit();
}


export async function craftItem(payload: { userId: string; baseItemId: string; materialItemId: string; targetItemId: string; }): Promise<{ success: boolean; error?: string }> {
  const { userId, baseItemId, materialItemId, targetItemId } = payload;
  
  const db = getAdminDb();

  // 1. Check for system locks and active battles
  const settingsSnap = await db.collection('system_settings').doc('general').get();
  if (settingsSnap.exists() && (settingsSnap.data()?.isCraftingLocked || settingsSnap.data()?.isMissionSubmissionLocked)) {
    return { success: false, error: settingsSnap.data()?.lockReason || '合成系統暫時維護中。' };
  }

  const activeBattleQuery = db.collection('combatEncounters').where('status', '==', 'active').limit(1);
  const activeBattleSnap = await activeBattleQuery.get();
  if (!activeBattleSnap.empty) {
      return { success: false, error: '⚠️ 共鬥期間，工坊暫停運作！請優先支援戰場！' };
  }
  // --- End Lock Check ---

  if (!userId || !baseItemId || !materialItemId || !targetItemId) {
    return { success: false, error: '缺少合成所需的所有資訊。' };
  }
  
  if (baseItemId === materialItemId) {
    return { success: false, error: '基底與材料不能是同一個物品。' };
  }

  const userRef = db.collection('users').doc(userId);
  const baseItemRef = db.collection('items').doc(baseItemId);
  const materialItemRef = db.collection('items').doc(materialItemId);
  const targetItemRef = db.collection('items').doc(targetItemId);

  try {
    await db.runTransaction(async (transaction: Transaction) => {
      const [userDoc, baseItemDoc, materialItemDoc, targetItemDoc] = await Promise.all([
        transaction.get(userRef),
        transaction.get(baseItemRef),
        transaction.get(materialItemRef),
        transaction.get(targetItemRef),
      ]);

      if (!userDoc.exists) throw new Error('找不到您的角色資料。');
      if (!baseItemDoc.exists || !materialItemDoc.exists || !targetItemDoc.exists) {
        throw new Error('合成所選的其中一項物品不存在。');
      }
      
      const user = userDoc.data() as User;
      const baseItem = baseItemDoc.data() as Item;
      const materialItem = materialItemDoc.data() as Item;
      const targetItem = targetItemDoc.data() as Item;

      // 1. Verify item types
      if (baseItem.itemTypeId !== 'equipment') throw new Error('基底物品必須是「裝備」。');
      if (materialItem.itemTypeId !== 'special') throw new Error('材料必須是「特殊道具」。');
      if (targetItem.itemTypeId !== 'equipment' || targetItem.isPublished) throw new Error('合成目標必須是未上架的裝備。');

      // 2. Verify player owns the items
      const userItems = user.items || [];
      if (!userItems.includes(baseItemId)) throw new Error(`您沒有「${baseItem.name}」。`);
      if (!userItems.includes(materialItemId)) throw new Error(`您沒有「${materialItem.name}」。`);
      
      // 3. Prevent crafting duplicate equipment
      if (targetItem.itemTypeId === 'equipment' && userItems.includes(targetItemId)) {
        throw new Error(`您已經擁有目標裝備「${targetItem.name}」，無法重複合成。`);
      }

      // 4. Perform atomic update
      const newItemsArray = [...userItems];
      const baseIndex = newItemsArray.indexOf(baseItemId);
      if (baseIndex > -1) newItemsArray.splice(baseIndex, 1);
      const materialIndex = newItemsArray.indexOf(materialItemId);
      if (materialIndex > -1) newItemsArray.splice(materialIndex, 1);
      newItemsArray.push(targetItemId);

      // Ghost Equipment Fix: Also update equipment array
      let newEquipment = [...(user.equipment || [])];
      if (newEquipment.includes(baseItemId)) {
          newEquipment = newEquipment.filter(id => id !== baseItemId);
      }
      if (newEquipment.includes(materialItemId)) { // Unlikely but for safety
          newEquipment = newEquipment.filter(id => id !== materialItemId);
      }

      transaction.update(userRef, {
        items: newItemsArray,
        equipment: newEquipment,
      });
      
      // 5. Create activity log
      const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `合成了裝備「${targetItem.name}」`,
        change: `消耗了 ${baseItem.name} 與 ${materialItem.name}`
      });

    });

    // 6. After successful transaction, reset equipped items in active battles
    await resetUserEquipmentInActiveBattles(userId, baseItemId, targetItemId);

    return { success: true };
  } catch (error: any) {
    console.error('Item crafting failed:', error);
    return { success: false, error: error.message || '合成失敗，請稍後再試。' };
  }
}
