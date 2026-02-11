
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { User, Item } from '@/lib/types';
import { checkAndAwardAchievements } from './utils/achievement-checker';

interface BuyItemPayload {
  userId: string;
  itemId: string;
}

export async function buyItem(payload: BuyItemPayload): Promise<{ success: boolean; error?: string; unlockedTitles?: string[] }> {
  const { userId, itemId } = payload;
  if (!userId || !itemId) {
    return { success: false, error: '缺少使用者或道具資訊。' };
  }

  const db = getAdminDb();
  const userRef = db.collection('users').doc(userId);
  const itemRef = db.collection('items').doc(itemId);

  let updatedUserDataForCheck: User | null = null;

  try {
    await db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);
      const itemDoc = await transaction.get(itemRef);

      if (!userDoc.exists) {
        throw new Error('找不到您的角色資料。');
      }
      if (!itemDoc.exists) {
        throw new Error('找不到該道具，可能已被下架。');
      }

      const user = userDoc.data() as User;
      const item = itemDoc.data() as Item;
      
      // 1. Check if user can afford the item
      if (user.currency < item.price) {
        throw new Error('您的貨幣不足。');
      }

      // 2. Check race requirement
      if (item.raceId !== 'all' && user.raceId !== item.raceId) {
        throw new Error('您的種族不符合購買此道具的條件。');
      }
      
      // 3. Check faction requirement - allow buying 'common' and own faction's items
      if (item.factionId !== 'common' && item.factionId !== 'wanderer' && user.factionId !== item.factionId) {
         throw new Error('您的陣營無法購買此道具。');
      }

      // 4. Check for unique equipment
      const userItems = user.items || [];
      if (item.itemTypeId === 'equipment' && userItems.includes(item.id)) {
        throw new Error('您已經擁有此裝備，無法重複購買。');
      }
      
      // Prepare data for achievement check
      updatedUserDataForCheck = {
          ...user,
          items: [...userItems, itemId],
      };

      // All checks passed, perform the updates
      // We manually construct the new array to allow for duplicates (stacking)
      const newItemsArray = [...userItems, itemId];
      
      const userUpdateData = {
        currency: FieldValue.increment(-item.price),
        items: newItemsArray,
      };
      
      transaction.update(userRef, userUpdateData);
      
      // Create an activity log entry
       const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
       transaction.set(activityLogRef, {
            id: activityLogRef.id,
            userId: userId,
            timestamp: FieldValue.serverTimestamp(),
            description: `購買了道具「${item.name}」`,
            change: `-${item.price} 貨幣`
       });
    });

    let unlockedTitles: string[] = [];
    if (updatedUserDataForCheck) {
      unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }

    return { success: true, unlockedTitles };
  } catch (error: any) {
    console.error('Item purchase failed with Admin SDK:', error);
    return { success: false, error: error.message || '購買失敗，請稍後再試。' };
  }
}
