
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { getCachedAutoTitles } from '@/lib/get-cached-titles';
import type { User, Title, StatKey, Item } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { getGameData } from '../get-game-data';

export async function checkAndAwardAchievements(
  userId: string,
  updatedUserData: User
): Promise<string[]> {
  try {
    const autoUnlockRules: Title[] = await getCachedAutoTitles();
    if (!autoUnlockRules || autoUnlockRules.length === 0) {
      return [];
    }

    const needsItemData = autoUnlockRules.some(
      rule => rule.unlockCondition?.statKey === 'owned_special_item_count'
    );
    let allItems: Item[] = [];
    let ownedSpecialItemCount: number | undefined;

    if (needsItemData) {
        const gameDataResult = await getGameData();
        if (gameDataResult.data) {
            allItems = gameDataResult.data.items;
            const userItemIds = new Set(updatedUserData.items || []);
            ownedSpecialItemCount = allItems.filter(
                item => item.itemTypeId === 'special' && userItemIds.has(item.id)
            ).length;
        }
    }

    const unlockedTitlesToAward: Title[] = [];

    for (const rule of autoUnlockRules) {
      // If user already has the title, skip
      if (updatedUserData.titles?.includes(rule.id)) continue;
      
      const condition = rule.unlockCondition;
      if (!condition || !condition.enabled) continue;

      const { statKey, threshold, itemId, skillId } = condition;
      
      // Determine the value from the in-memory user data
      let currentValue = 0;
      if (statKey === 'owned_special_item_count') {
        currentValue = ownedSpecialItemCount ?? 0;
      } else if (statKey === 'honor_points') {
        currentValue = updatedUserData.honorPoints || 0;
      } else if (statKey === 'currency_accumulated') {
        currentValue = updatedUserData.stats?.currency_accumulated || 0;
      } else if (statKey === 'item_usage_count' && itemId) {
        currentValue = updatedUserData.stats?.item_usage_count?.[itemId] || 0;
      } else if (statKey === 'item_zero_damage_count' && itemId) {
        currentValue = updatedUserData.stats?.item_zero_damage_count?.[itemId] || 0;
      } else if (statKey === 'skill_usage_count' && skillId) {
        currentValue = updatedUserData.stats?.skill_usage_count?.[skillId] || 0;
      } else if (updatedUserData.stats) {
        // Handle generic stat keys
        currentValue = updatedUserData.stats[statKey] || 0;
      }

      // Check if threshold is met
      if (currentValue >= threshold) {
        unlockedTitlesToAward.push(rule);
        // Update in-memory data to prevent re-triggering within the same check
        if (!updatedUserData.titles) updatedUserData.titles = [];
        updatedUserData.titles.push(rule.id);
      }
    }

    // Only write to DB if there are new titles
    if (unlockedTitlesToAward.length > 0) {
      const db = getAdminDb();
      const userRef = db.collection('users').doc(userId);
      const newTitleIds = unlockedTitlesToAward.map(t => t.id);

      await userRef.update({
        titles: FieldValue.arrayUnion(...newTitleIds),
      });

      // Create activity logs
      const batch = db.batch();
      unlockedTitlesToAward.forEach(title => {
        const activityLogRef = userRef.collection('activityLogs').doc();
        batch.set(activityLogRef, {
            id: activityLogRef.id,
            userId: userId,
            timestamp: FieldValue.serverTimestamp(),
            description: `達成條件，解鎖了稱號「${title.name}」`,
            change: `獲得稱號`
        });
      });
      await batch.commit();

      console.log(`Awarded ${unlockedTitlesToAward.length} titles to user ${userId}`);
      return unlockedTitlesToAward.map(t => t.name); // Return names for the toast
    }

    return [];
  } catch (error) {
    console.error('Error in checkAndAwardAchievements:', error);
    // Do not throw error to not interrupt the main action
    return [];
  }
}
