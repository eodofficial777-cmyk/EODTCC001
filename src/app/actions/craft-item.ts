'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue, Transaction, DocumentReference } from 'firebase-admin/firestore';
import type { User, Item, CombatEncounter } from '@/lib/types';
import { getDocs, query, collection, where, writeBatch, doc, getFirestore, updateDoc } from 'firebase/firestore';
import { initializeApp, getApps } from 'firebase/app';
import { firebaseConfig } from '@/firebase/config';

// We need the client SDK for the battle reset logic, but Admin SDK for the main transaction.
let app;
if (!getApps().length) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApps()[0];
}
const clientDb = getFirestore(app);


// Helper function to reset a user's equipped items in active battles using CLIENT SDK
async function resetUserEquipmentInActiveBattles(userId: string) {
    const q = query(collection(clientDb, 'combatEncounters'), where('status', 'in', ['preparing', 'active']));
    const querySnapshot = await getDocs(q);
    
    const batch = writeBatch(clientDb);

    querySnapshot.forEach(docSnap => {
        const encounter = docSnap.data() as CombatEncounter;
        if (encounter.participants && encounter.participants[userId]) {
            const userParticipant = encounter.participants[userId];
            if (userParticipant.equippedItems && userParticipant.equippedItems.length > 0) {
                 const battleDocRef = doc(clientDb, 'combatEncounters', docSnap.id);
                 const fieldPath = `participants.${userId}.equippedItems`;
                 batch.update(battleDocRef, { [fieldPath]: [] });
            }
        }
    });

    await batch.commit();
}


export async function craftItem(payload: { userId: string; baseItemId: string; materialItemId: string; targetItemId: string; }): Promise<{ success: boolean; error?: string }> {
  const { userId, baseItemId, materialItemId, targetItemId } = payload;
  
  if (!userId || !baseItemId || !materialItemId || !targetItemId) {
    return { success: false, error: '缺少合成所需的所有資訊。' };
  }
  
  if (baseItemId === materialItemId) {
    return { success: false, error: '基底與材料不能是同一個物品。' };
  }

  const db = getAdminDb(); // Use Admin SDK
  const userRef = db.collection('users').doc(userId);
  const baseItemRef = db.collection('items').doc(baseItemId);
  const materialItemRef = db.collection('items').doc(materialItemId);
  const targetItemRef = db.collection('items').doc(targetItemId);

  try {
    const result = await db.runTransaction(async (transaction: Transaction) => {
      const [userDoc, baseItemDoc, materialItemDoc, targetItemDoc] = await Promise.all([
        transaction.get(userRef),
        transaction.get(baseItemRef),
        transaction.get(materialItemRef),
        transaction.get(targetItemRef),
      ]);

      if (!userDoc.exists) throw new Error('找不到您的角色資料。');
      if (!baseItemDoc.exists() || !materialItemDoc.exists() || !targetItemDoc.exists()) {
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

      // 3. Perform atomic update using FieldValue for array operations
      const itemsToRemove = [baseItemId, materialItemId];
      
      // Admin SDK doesn't have a direct equivalent of client's array filter + push.
      // We read, modify in memory, then write back the entire array.
      const newItemsArray = userItems.filter(id => !itemsToRemove.includes(id));
      newItemsArray.push(targetItemId);

      transaction.update(userRef, {
        items: newItemsArray,
      });
      
      // 4. Create activity log
      const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `合成了裝備「${targetItem.name}」`,
        change: `消耗了 ${baseItem.name} 與 ${materialItem.name}`
      });

      return { baseItemName: baseItem.name, materialItemName: materialItem.name, targetItemName: targetItem.name };
    });

    // 5. After successful transaction, reset equipped items in active battles
    await resetUserEquipmentInActiveBattles(userId);

    return { success: true };
  } catch (error: any) {
    console.error('Item crafting failed:', error);
    return { success: false, error: error.message || '合成失敗，請稍後再試。' };
  }
}
