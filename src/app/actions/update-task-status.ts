'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { Task, TaskType, User, Item } from '@/lib/types';
import { getGameData } from './get-game-data';
import { revalidatePath } from 'next/cache';
import { checkAndAwardAchievements } from './utils/achievement-checker';

interface UpdateTaskStatusPayload {
  taskId: string;
  status: 'approved' | 'rejected';
  rejectionReason?: string;
}

export async function updateTaskStatus(payload: UpdateTaskStatusPayload): Promise<{ success: boolean; error?: string; unlockedTitles?: string[] }> {
  const { taskId, status, rejectionReason } = payload;
  
  if (!taskId) {
    return { success: false, error: '缺少任務 ID。' };
  }
  
  const adminDb = getAdminDb();
  const taskRef = adminDb.collection('tasks').doc(taskId);
  let updatedUserDataForCheck: User | null = null;
  let userId = '';

  try {
    const { data: gameData, error: gameDataError } = await getGameData();
    if (gameDataError) throw new Error(gameDataError);
    const allItems = gameData?.items || [];
    
    await adminDb.runTransaction(async (transaction) => {
      const taskSnap = await transaction.get(taskRef);

      if (!taskSnap.exists) throw new Error('找不到指定的任務。');

      const task = taskSnap.data() as Task;
      userId = task.userId;
      if (task.status !== 'pending') throw new Error(`此任務的狀態已經是「${task.status}」，無法重複審核。`);
      
      const userRef = adminDb.collection('users').doc(task.userId);
      const taskTypeRef = adminDb.collection('taskTypes').doc(task.taskTypeId);
      const taskTypeSnap = await transaction.get(taskTypeRef);
      if (!taskTypeSnap.exists) throw new Error(`找不到任務類型 (ID: ${task.taskTypeId})`);
      const taskType = taskTypeSnap.data() as TaskType;

      if (status === 'rejected') {
        transaction.update(taskRef, {
            status: 'rejected',
            adminComment: rejectionReason || null,
            rejectedAt: FieldValue.serverTimestamp(),
        });

        // 從玩家的 tasks 陣列中移除，解除 singleSubmission 鎖定，讓玩家可以重新提交
        transaction.update(userRef, {
            tasks: FieldValue.arrayRemove({ taskId: taskId, taskTypeId: task.taskTypeId })
        });
        
        // 寫入玩家活動紀錄
        const activityLogRef = adminDb.collection(`users/${task.userId}/activityLogs`).doc();
        transaction.set(activityLogRef, {
            id: activityLogRef.id,
            userId: task.userId,
            timestamp: FieldValue.serverTimestamp(),
            description: `任務「${taskType.name}」審核未通過${rejectionReason ? `，原因：${rejectionReason}` : ''}`,
            change: '審核未通過'
        });
        return;
      }
      
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists) throw new Error(`找不到提交任務的使用者 (ID: ${task.userId})`);
      const userData = userSnap.data() as User;

      transaction.update(taskRef, { status: 'approved' });

      const userUpdateData: { [key: string]: any } = {};
      
      const categoryKey = `stats.task_type_${taskType.category}_count`;
      userUpdateData[categoryKey] = FieldValue.increment(1);

      if(task.currencyAwarded > 0) {
        userUpdateData.currency = FieldValue.increment(task.currencyAwarded);
        userUpdateData.totalCurrencyEarned = FieldValue.increment(task.currencyAwarded);
        userUpdateData['stats.currency_accumulated'] = FieldValue.increment(task.currencyAwarded);
      }
      if(task.honorPointsAwarded > 0) userUpdateData.honorPoints = FieldValue.increment(task.honorPointsAwarded);
      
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
                  currentItems.push(itemToAdd);
              } else {
                  if (!currentItems.includes(itemToAdd)) {
                      currentItems.push(itemToAdd);
                  }
              }
          });
          
          userUpdateData.items = currentItems;
      }

      // Prepare a deep copy for achievement checking
      updatedUserDataForCheck = {
        ...userData,
        titles: [...(userData.titles || [])],
        items: [...(userData.items || [])],
        stats: { ...(userData.stats || {}) }
      };

      updatedUserDataForCheck.honorPoints = (userData.honorPoints || 0) + task.honorPointsAwarded;
      
      const userCategoryKey = `task_type_${taskType.category}_count`;
      if (updatedUserDataForCheck.stats) {
          updatedUserDataForCheck.stats[userCategoryKey] = (updatedUserDataForCheck.stats[userCategoryKey] || 0) + 1;
      }
      
      if (task.currencyAwarded > 0) {
        if (!updatedUserDataForCheck.stats.currency_accumulated) updatedUserDataForCheck.stats.currency_accumulated = 0;
        updatedUserDataForCheck.stats.currency_accumulated += task.currencyAwarded;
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

      transaction.update(userRef, userUpdateData);

      if (task.honorPointsAwarded > 0 && task.scoreContributionTo) {
        const seasonRef = adminDb.collection('war-seasons').doc('current');
        const seasonUpdate: { [key: string]: any } = { 
            [`${task.scoreContributionTo}.rawScore`]: FieldValue.increment(task.honorPointsAwarded),
        };
        if (task.userFactionId !== 'wanderer') {
            seasonUpdate[`${task.scoreContributionTo}.activePlayers`] = FieldValue.arrayUnion(task.userId);
        }
        transaction.update(seasonRef, seasonUpdate);
      }

      const activityLogRef = adminDb.collection(`users/${task.userId}/activityLogs`).doc();
      const changeDescription = `+${task.honorPointsAwarded} 榮譽, +${task.currencyAwarded} 貨幣`;
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: task.userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `任務「${taskType.name}」審核通過`,
        change: changeDescription
      });
    });

    let unlockedTitles: string[] = [];
    if (updatedUserDataForCheck && userId) {
      unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }
    
    revalidatePath('/dashboard/admin');

    return { success: true, unlockedTitles };
  } catch (error: any) {
    console.error('Task status update failed with Admin SDK:', error);
    return { success: false, error: error.message || '更新任務狀態失敗。' };
  }
}