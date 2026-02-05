

'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { Task, TaskType, User, Item } from '@/lib/types';
import { checkAndAwardAchievements } from './utils/achievement-checker';
import { getGameData } from './get-game-data';


interface SubmitTaskPayload {
  userId: string;
  userName: string;
  userFactionId: string;
  taskTypeId: string;
  submissionUrl: string;
  title?: string;
  factionContribution?: 'yelu' | 'association' | 'none';
}

export async function submitTask(payload: SubmitTaskPayload): Promise<{ success: boolean; error?: string; unlockedTitles?: string[] }> {
  const {
    userId,
    userName,
    userFactionId,
    taskTypeId,
    submissionUrl,
    title,
    factionContribution,
  } = payload;
  
  if (!userId || !taskTypeId || !submissionUrl) {
    return { error: '缺少必要的提交資訊。' };
  }
  
  const adminDb = getAdminDb();
  let updatedUserDataForCheck: User | null = null;

  try {
    
    // --- Manual & Automatic Lock Check ---
    const settingsSnap = await adminDb.collection('system_settings').doc('general').get();
    if (settingsSnap.exists() && settingsSnap.data()?.isMissionSubmissionLocked) {
        return { 
            success: false, 
            error: settingsSnap.data()?.lockReason || '目前任務提交功能已關閉。' 
        };
    }

    const activeBattleQuery = adminDb.collection('combatEncounters').where('status', '==', 'active').limit(1);
    const activeBattleSnap = await activeBattleQuery.get();
    if (!activeBattleSnap.empty) {
        return { 
            success: false, 
            error: '⚠️ 檢測到高強度災獸反應！所有人員請優先前往共鬥戰場，任務中心暫時關閉。' 
        };
    }
    // --- End Lock Check ---


    // --- Pre-transaction validation ---
    const allGameData = await getGameData();
    if (allGameData.error) throw new Error(allGameData.error);
    const allTaskTypes = allGameData.data?.taskTypes || [];
    const allItems = allGameData.data?.items || [];

    const taskType = allTaskTypes.find(t => t.id === taskTypeId);
    if (!taskType) throw new Error('無效的任務類型');

    // 1. Check for duplicate URL
    const duplicateUrlQuery = adminDb.collection('tasks').where('submissionUrl', '==', submissionUrl);
    const duplicateSnapshot = await duplicateUrlQuery.get();
    if (!duplicateSnapshot.empty) {
      throw new Error('這個噗浪網址已經被提交過了。');
    }

    const nonRejectedStatuses = ['pending', 'approved'];

    // 2. Check for single submission
    if (taskType.singleSubmission) {
      const singleSubmissionQuery = adminDb.collection('tasks')
        .where('userId', '==', userId)
        .where('taskTypeId', '==', taskTypeId)
        .where('status', 'in', nonRejectedStatuses);
      const singleSubmissionSnapshot = await singleSubmissionQuery.get();
      if (!singleSubmissionSnapshot.empty) {
        throw new Error('您已經提交過此類型的任務，且其狀態為「審核中」或「已通過」。');
      }
    }
    
    // 3. Check for exclusive group submission
    if (taskType.exclusiveGroupId) {
      const siblingTaskTypeIds = allTaskTypes
        .filter(t => t.exclusiveGroupId === taskType.exclusiveGroupId)
        .map(t => t.id);

      if (siblingTaskTypeIds.length > 0) {
        const exclusiveGroupQuery = adminDb.collection('tasks')
          .where('userId', '==', userId)
          .where('taskTypeId', 'in', siblingTaskTypeIds)
          .where('status', 'in', nonRejectedStatuses);
        const exclusiveGroupSnapshot = await exclusiveGroupQuery.get();
        if (!exclusiveGroupSnapshot.empty) {
          throw new Error('您已經提交過此互斥群組中的其他任務。');
        }
      }
    }
    
    // --- Firestore Transaction ---
    const userRef = adminDb.collection('users').doc(userId);
    await adminDb.runTransaction(async (transaction) => {
      const seasonRef = adminDb.collection('war-seasons').doc('current');
      const userDoc = await transaction.get(userRef);
      
      if (!userDoc.exists) {
        throw new Error('找不到使用者資料');
      }
      const userData = userDoc.data() as User;
      
      const newTaskRef = adminDb.collection('tasks').doc();
      const newTaskDataForUser = { taskId: newTaskRef.id, taskTypeId: taskTypeId };

      let scoreContributionTarget: 'yelu' | 'association' | null = null;
      if (userFactionId === 'wanderer') {
        if (factionContribution === 'yelu' || factionContribution === 'association') {
          scoreContributionTarget = factionContribution;
        }
      } else if (userFactionId === 'yelu' || userFactionId === 'association') {
        scoreContributionTarget = userFactionId;
      }

      transaction.set(newTaskRef, {
        id: newTaskRef.id,
        userId,
        userName,
        userFactionId,
        taskTypeId,
        title: title || '',
        submissionUrl,
        honorPointsAwarded: taskType.honorPoints,
        currencyAwarded: taskType.currency,
        submissionDate: FieldValue.serverTimestamp(),
        status: taskType.requiresApproval ? 'pending' : 'approved',
        factionContribution: factionContribution || null,
        scoreContributionTo: scoreContributionTarget,
      });
      
      let honorToAward = 0;
      let currencyToAward = 0;
      if (!taskType.requiresApproval) {
        honorToAward = taskType.honorPoints;
        currencyToAward = taskType.currency;
      }

      const userUpdateData: { [key: string]: any } = {
        tasks: FieldValue.arrayUnion(newTaskDataForUser),
        'stats.task_submitted_count': FieldValue.increment(1),
      };

      if (!taskType.requiresApproval) {
          const categoryKey = `stats.task_type_${taskType.category}_count`;
          userUpdateData[categoryKey] = FieldValue.increment(1);
      }

      if (currencyToAward > 0) {
        userUpdateData.currency = FieldValue.increment(currencyToAward);
        userUpdateData.totalCurrencyEarned = FieldValue.increment(currencyToAward);
        userUpdateData['stats.currency_accumulated'] = FieldValue.increment(currencyToAward);
      }
      if (honorToAward > 0) {
        userUpdateData.honorPoints = FieldValue.increment(honorToAward);
      }
      if (!taskType.requiresApproval && taskType.titleAwarded) {
          userUpdateData.titles = FieldValue.arrayUnion(taskType.titleAwarded);
      }
      
      // Handle item rewards with stacking logic
      if (!taskType.requiresApproval && taskType.itemAwarded) {
        const itemToAdd = taskType.itemAwarded;
        const itemInfo = allItems.find(i => i.id === itemToAdd);
        const userItems = userData.items || [];
        const stackableTypes: Item['itemTypeId'][] = ['consumable', 'special', 'stat_boost'];

        if (itemInfo && stackableTypes.includes(itemInfo.itemTypeId)) {
          // Allow stacking for specified item types
          const newItems = [...userItems, itemToAdd];
          userUpdateData.items = newItems;
        } else {
          // Default to unique logic for equipment or other types
          if (!userItems.includes(itemToAdd)) {
            userUpdateData.items = FieldValue.arrayUnion(itemToAdd);
          }
        }
      }

      transaction.update(userRef, userUpdateData);
      
      // Prepare data for achievement check after transaction
      updatedUserDataForCheck = { ...userData };
      if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
      updatedUserDataForCheck.honorPoints = (userData.honorPoints || 0) + honorToAward;
      updatedUserDataForCheck.stats.task_submitted_count = (userData.stats?.task_submitted_count || 0) + 1;
      
      if (!taskType.requiresApproval) {
          const categoryKey = `task_type_${taskType.category}_count`;
          if (updatedUserDataForCheck.stats) {
            updatedUserDataForCheck.stats[categoryKey] = (updatedUserDataForCheck.stats[categoryKey] || 0) + 1;
          }
      }
      
      if (currencyToAward > 0) updatedUserDataForCheck.stats.currency_accumulated = (userData.stats?.currency_accumulated || 0) + currencyToAward;
      if (!taskType.requiresApproval && taskType.titleAwarded) updatedUserDataForCheck.titles.push(taskType.titleAwarded);


      if (honorToAward > 0 && scoreContributionTarget) {
        const seasonUpdate: { [key: string]: any } = { 
            [`${scoreContributionTarget}.rawScore`]: FieldValue.increment(honorToAward) 
        };
        if (userFactionId !== 'wanderer' && userId) {
             seasonUpdate[`${scoreContributionTarget}.activePlayers`] = FieldValue.arrayUnion(userId);
        }
        transaction.update(seasonRef, seasonUpdate);
      }
      
      const activityLogRef = adminDb.collection(`users/${userId}/activityLogs`).doc();
      const changeDescription = taskType.requiresApproval 
        ? '任務已提交審核' 
        : `+${taskType.honorPoints} 榮譽, +${taskType.currency} 貨幣`;
        
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `提交任務「${taskType.name}」`,
        change: changeDescription
      });
    });
    
    let unlockedTitles: string[] = [];
    if (updatedUserDataForCheck) {
      unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }
    
    return { success: true, unlockedTitles };
  } catch (error: any) {
    console.error('Task submission failed with Admin SDK:', error);
    return { success: false, error: error.message || '任務提交失敗，請稍後再試。' };
  }
}
