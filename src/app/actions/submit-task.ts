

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
            error: settingsSnap.data()?.missionLockReason || '目前任務提交功能已關閉。' 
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

    // 1. Check for duplicate URL (排除 rejected 狀態，允許被拒絕的玩家重新提交)
    const duplicateUrlQuery = adminDb.collection('tasks')
        .where('submissionUrl', '==', submissionUrl)
        .where('status', 'in', ['pending', 'approved']);
    const duplicateSnapshot = await duplicateUrlQuery.get();
    if (!duplicateSnapshot.empty) {
        throw new Error('這個噗浪網址已有一筆「審核中」或「已通過」的提交紀錄。');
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
      
      const userUpdateData: { [key: string]: any } = {
        tasks: FieldValue.arrayUnion(newTaskDataForUser),
        'stats.task_submitted_count': FieldValue.increment(1),
      };

      // Prepare a deep copy for achievement checking.
      updatedUserDataForCheck = {
        ...userData,
        titles: [...(userData.titles || [])],
        items: [...(userData.items || [])],
        stats: { ...(userData.stats || {}) }
      };

      // If the task does not require approval, award points/items immediately.
      if (!taskType.requiresApproval) {
          const categoryKey = `stats.task_type_${'\'\'\''}taskType.category}_count`;
          userUpdateData[categoryKey] = FieldValue.increment(1);

          if (taskType.currency > 0) {
            userUpdateData.currency = FieldValue.increment(taskType.currency);
            userUpdateData.totalCurrencyEarned = FieldValue.increment(taskType.currency);
            userUpdateData['stats.currency_accumulated'] = FieldValue.increment(taskType.currency);
          }
          if (taskType.honorPoints > 0) {
            userUpdateData.honorPoints = FieldValue.increment(taskType.honorPoints);
          }
          if (taskType.titleAwarded) {
              userUpdateData.titles = FieldValue.arrayUnion(taskType.titleAwarded);
          }

          const allItemsToAward: string[] = [
              ...(taskType.itemsAwarded || []),
              ...(taskType.itemAwarded && !taskType.itemsAwarded?.includes(taskType.itemAwarded) ? [taskType.itemAwarded] : []),
          ];

          if (allItemsToAward.length > 0) {
              let currentItems = [...(userData.items || [])];
              const stackableTypes: Item['itemTypeId'][] = ['consumable', 'special', 'stat_boost'];
              
              allItemsToAward.forEach(itemToAdd => {
                  const itemInfo = allItems.find(i => i.id === itemToAdd);
                  if (itemInfo && stackableTypes.includes(itemInfo.itemTypeId)) {
                      currentItems.push(itemToAdd); // 可堆疊，直接加
                  } else {
                      if (!currentItems.includes(itemToAdd)) {
                          currentItems.push(itemToAdd); // 不可堆疊，只加一次
                      }
                  }
              });
              
              userUpdateData.items = currentItems;
          }
          
          if (taskType.honorPoints > 0 && scoreContributionTarget) {
            const seasonRef = adminDb.collection('war-seasons').doc('current');
            const seasonUpdate: { [key: string]: any } = { 
                [`${'\'\'\''}scoreContributionTarget}.rawScore`]: FieldValue.increment(taskType.honorPoints),
            };
            if (userFactionId !== 'wanderer') {
                seasonUpdate[`${'\'\'\''}scoreContributionTarget}.activePlayers`] = FieldValue.arrayUnion(userId);
            }
            transaction.update(seasonRef, seasonUpdate);
          }

          // Also update the object for the achievement check
          updatedUserDataForCheck.honorPoints = (userData.honorPoints || 0) + taskType.honorPoints;
          updatedUserDataForCheck.stats.task_submitted_count = (userData.stats?.task_submitted_count || 0) + 1;
          const checkCategoryKey = `task_type_${'\'\'\''}taskType.category}_count`;
          if(updatedUserDataForCheck.stats) {
            updatedUserDataForCheck.stats[checkCategoryKey] = (updatedUserDataForCheck.stats[checkCategoryKey] || 0) + 1;
          }
          if (taskType.currency > 0) {
            updatedUserDataForCheck.stats.currency_accumulated = (userData.stats?.currency_accumulated || 0) + taskType.currency;
          }
          if (taskType.titleAwarded) {
            updatedUserDataForCheck.titles.push(taskType.titleAwarded);
          }
          
          if (allItemsToAward.length > 0) {
              let currentItems = [...(updatedUserDataForCheck.items || [])];
              const stackableTypes: Item['itemTypeId'][] = ['consumable', 'special', 'stat_boost'];
              
              allItemsToAward.forEach(itemToAdd => {
                  const itemInfo = allItems.find(i => i.id === itemToAdd);
                  if (itemInfo && stackableTypes.includes(itemInfo.itemTypeId)) {
                      currentItems.push(itemToAdd);
                  } else {
                      if (!currentItems.includes(itemToAdd)) {
                          currentItems.push(itemToAdd);
                      }
                  }
              });
              updatedUserDataForCheck.items = currentItems;
          }
      }

      transaction.update(userRef, userUpdateData);
      
      const activityLogRef = adminDb.collection(`users/${'\'\'\''}userId}/activityLogs`).doc();
      const changeDescription = taskType.requiresApproval 
        ? '任務已提交審核' 
        : `+${'\'\'\''}taskType.honorPoints} 榮譽, +${'\'\'\''}taskType.currency} 貨幣`;
        
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `提交任務「${'\'\'\''}taskType.name}」`,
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
    
