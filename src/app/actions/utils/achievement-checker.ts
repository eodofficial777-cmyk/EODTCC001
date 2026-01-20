
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { getAutoUnlockTitles } from '@/lib/get-cached-rules';
import type { User, Title } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';

export async function checkAndAwardAchievements(
  userId: string,
  updatedUserData: User
): Promise<string[]> {
  try {
    const autoUnlockRules = await getAutoUnlockTitles();
    if (!autoUnlockRules || autoUnlockRules.length === 0) {
      return [];
    }

    const userStats = updatedUserData.statistics || {};
    const userTitles = updatedUserData.titles || [];

    const newTitlesToAward: Title[] = [];

    for (const rule of autoUnlockRules) {
      if (rule.unlockCondition?.enabled && !userTitles.includes(rule.id)) {
        const { statKey, threshold } = rule.unlockCondition;
        const currentStatValue = userStats[statKey] || 0;

        if (currentStatValue >= threshold) {
          newTitlesToAward.push(rule);
        }
      }
    }

    if (newTitlesToAward.length > 0) {
      const db = getAdminDb();
      const userRef = db.collection('users').doc(userId);
      const newTitleIds = newTitlesToAward.map(t => t.id);

      await userRef.update({
        titles: FieldValue.arrayUnion(...newTitleIds),
      });

      const batch = db.batch();
      newTitlesToAward.forEach(title => {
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

      console.log(`Awarded ${newTitlesToAward.length} titles to user ${userId}`);
      return newTitlesToAward.map(t => t.name);
    }

    return [];
  } catch (error) {
    console.error('Error in checkAndAwardAchievements:', error);
    // Do not throw error to not interrupt the main action
    return [];
  }
}
