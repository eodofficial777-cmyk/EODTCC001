'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';

interface TitleCheckRequest {
  statKey: string;
  currentValue: number;
  specificId?: string; // itemId 或 skillId
}

export async function checkAndUnlockTitles(userId: string, checks: TitleCheckRequest[]) {
  if (checks.length === 0) return;

  const db = getAdminDb();
  const newTitles: string[] = [];
  const newTitleNames: string[] = [];

  try {
    // 為了效能，我們平行處理所有的檢查請求
    await Promise.all(checks.map(async (check) => {
      // 1. 搜尋符合該 statKey 的自動發放稱號
      const titlesQuery = db.collection('titles')
        .where('isManual', '==', false)
        .where('unlockCondition.enabled', '==', true)
        .where('unlockCondition.statKey', '==', check.statKey);

      const snapshot = await titlesQuery.get();

      if (snapshot.empty) return;

      snapshot.forEach(doc => {
        const title = doc.data();
        const condition = title.unlockCondition;

        // 2. 嚴格比對特定 ID (如果稱號有指定特定道具/技能)
        if (condition.itemId && condition.itemId !== check.specificId) return;
        if (condition.skillId && condition.skillId !== check.specificId) return;

        // 3. 檢查數值是否達標
        if (check.currentValue >= condition.threshold) {
          // 這裡可以做一個優化：檢查 user 是否已經有這個稱號，
          // 但因為我們要用 arrayUnion，所以重複加也沒關係，交給 Firestore 處理即可。
          newTitles.push(doc.id);
          newTitleNames.push(title.name);
        }
      });
    }));

    // 4. 如果有解鎖新稱號，寫入 User
    if (newTitles.length > 0) {
      await db.collection('users').doc(userId).update({
        titles: FieldValue.arrayUnion(...newTitles)
      });
      console.log(`User ${userId} unlocked titles: ${newTitleNames.join(', ')}`);
      // 如果您有通知系統，可以在這裡發送通知
    }

  } catch (error) {
    console.error('Error checking titles:', error);
    // 稱號檢查失敗不應該中斷戰鬥流程，所以這裡只 Log 不 throw
  }
}
