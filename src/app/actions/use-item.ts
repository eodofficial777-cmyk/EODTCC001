'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { User, Item, AttributeEffect } from '@/lib/types';
import { checkAndAwardAchievements } from './utils/achievement-checker';

interface UseItemPayload {
  userId: string;
  itemId: string;
}

export async function useItem(payload: UseItemPayload): Promise<{ success: boolean; message: string; error?: string; type?: 'secret_text', unlockedTitles?: string[] }> {
  const { userId, itemId } = payload;
  if (!userId || !itemId) {
    return { success: false, error: '缺少使用者或道具資訊。', message: '' };
  }

  const db = getAdminDb();
  const userRef = db.collection('users').doc(userId);
  const itemRef = db.collection('items').doc(itemId);
  
  let updatedUserDataForCheck: User | null = null;

  try {
    const result = await db.runTransaction(async (transaction) => {
      const [userDoc, itemDoc] = await Promise.all([
        transaction.get(userRef),
        transaction.get(itemRef)
      ]);

      if (!userDoc.exists) throw new Error('找不到您的角色資料。');
      if (!itemDoc.exists) throw new Error('找不到該道具。');

      const user = userDoc.data() as User;
      const item = itemDoc.data() as Item;
      const userItems = user.items || [];
      const trigger = item.secretTrigger;

      // --- 1. Handle "Reveal Message" Secret Trigger ---
      if (trigger && trigger.type === 'reveal_message') {
        let shouldConsume = trigger.consumeOnTrigger === true;

        if (shouldConsume) {
          const itemIndex = userItems.indexOf(itemId);
          if (itemIndex === -1) throw new Error(`您的背包中沒有「${item.name}」。`);
          
          const newItems = [...userItems];
          newItems.splice(itemIndex, 1);
          transaction.update(userRef, { items: newItems });
        }

        const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
        transaction.set(activityLogRef, {
          id: activityLogRef.id,
          userId: userId,
          timestamp: FieldValue.serverTimestamp(),
          description: `查看了「${item.name}」的秘密`,
          change: shouldConsume ? `消耗 1 個 ${item.name}` : `閱讀訊息`,
        });

        return { 
          success: true, 
          message: trigger.successMessage || '你發現了一段古老的文字，但上面什麼也沒寫。',
          type: 'secret_text' as const
        };
      }

      // --- 2. Handle standard item usage (Stat Boost / Usable Special) ---
      const isStatBoost = item.itemTypeId === 'stat_boost';
      const isUsableSpecial = item.itemTypeId === 'special' && item.isUsable === true;
      if (!isStatBoost && !isUsableSpecial) {
        throw new Error(`「${item.name}」無法在此處使用。`);
      }
      
      const itemIndexInInventory = userItems.indexOf(itemId);
      if (itemIndexInInventory === -1) {
        throw new Error(`您的背包中沒有「${item.name}」。`);
      }

      const userUpdate: { [key: string]: any } = {};
      let logChanges: string[] = [];
      let finalMessage = `成功使用「${item.name}」。`;

      if (isStatBoost && item.effects) {
        item.effects.forEach(effect => {
          if ('attribute' in effect && (effect as AttributeEffect).operator === '+') {
            const attrEffect = effect as AttributeEffect;
            const key = `attributes.${attrEffect.attribute}`;
            const value = Number(attrEffect.value);
            if (!isNaN(value)) {
              userUpdate[key] = FieldValue.increment(value);
              logChanges.push(`${attrEffect.attribute.toUpperCase()} +${value}`);
            }
          }
        });
        if (logChanges.length > 0) {
            finalMessage = `成功使用「${item.name}」，能力值提升了：${logChanges.join(', ')}。`
        }
      }

      // --- Always increment generic item usage stat for achievement tracking ---
      const currentUsageCount = (user.stats?.item_usage_count?.[itemId] || 0) + 1;
      userUpdate[`stats.item_usage_count.${itemId}`] = currentUsageCount;
      
      if (trigger && trigger.type === 'usage_count') {
          const counterKey = trigger.counterKey || itemId;
          const newCount = (user.hiddenCounters?.[counterKey] || 0) + 1;
          userUpdate[`hiddenCounters.${counterKey}`] = newCount;
          
          if (trigger.awardTitleId && newCount >= (trigger.threshold || 1)) {
              if (!user.titles.includes(trigger.awardTitleId)) {
                  userUpdate.titles = FieldValue.arrayUnion(trigger.awardTitleId);
                  finalMessage += ` 你似乎因此解鎖了什麼！`;
              }
          }
      }

      const newItems = [...userItems];
      newItems.splice(itemIndexInInventory, 1);
      userUpdate.items = newItems;

      transaction.update(userRef, userUpdate);

      const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `使用了道具「${item.name}」`,
        change: logChanges.length > 0 ? logChanges.join(', ') : '消耗 1 個',
      });
      
      if (isUsableSpecial) {
        const adminNotificationRef = db.collection('admin-notifications').doc();
        transaction.set(adminNotificationRef, {
          id: adminNotificationRef.id,
          type: 'special_item_used',
          userId: userId,
          userName: user.roleName || '未知玩家',
          itemId: itemId,
          itemName: item.name || '未知道具',
          timestamp: FieldValue.serverTimestamp(),
          read: false,
        });
      }
      
      // Prepare data for achievement check after transaction
      updatedUserDataForCheck = { ...user, stats: { ...user.stats } };
      if (!updatedUserDataForCheck.stats.item_usage_count) updatedUserDataForCheck.stats.item_usage_count = {};
      updatedUserDataForCheck.stats.item_usage_count[itemId] = currentUsageCount;


      return { success: true, message: finalMessage };
    });

    let unlockedTitles: string[] = [];
    if (updatedUserDataForCheck) {
      unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }

    if (result.type === 'secret_text') {
      return { ...result, unlockedTitles };
    }

    if (unlockedTitles.length > 0) {
      result.message += ` 你解鎖了稱號：${unlockedTitles.join(', ')}！`;
    }

    return { ...result, unlockedTitles };

  } catch (error: any) {
    console.error('Item usage failed with Admin SDK:', error);
    return { success: false, error: error.message || '使用道具失敗，請稍後再試。', message: '' };
  }
}
