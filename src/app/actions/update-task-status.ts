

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
}

export async function updateTaskStatus(payload: UpdateTaskStatusPayload): Promise<{ success: boolean; error?: string; unlockedTitles?: string[] }> {
  const { taskId, status } = payload;
  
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
      userId = task.userId; // Assign userId for later use
      if (task.status !== 'pending') throw new Error(`此任務的狀態已經是「${task.status}」，無法重複審核。`);
      
      const userRef = adminDb.collection('users').doc(task.userId);

      if (status === 'rejected') {
        transaction.update(taskRef, { status: 'rejected' });
        // Early return if rejected, no further processing needed.
        return;
      }
      
      // If approved, proceed with reward logic
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists) throw new Error(`找不到提交任務的使用者 (ID: ${task.userId})`);
      const userData = userSnap.data() as User;

      const taskTypeRef = adminDb.collection('taskTypes').doc(task.taskTypeId);
      const taskTypeSnap = await transaction.get(taskTypeRef);
      if (!taskTypeSnap.exists) throw new Error(`找不到任務類型 (ID: ${task.taskTypeId})`);
      const taskType = taskTypeSnap.data() as TaskType;

      // Update task status
      transaction.update(taskRef, { status: 'approved' });

      // Prepare user data update
      const userUpdateData: { [key: string]: any } = {};
      
      if (taskType.category === 'main') {
        userUpdateData['stats.task_type_main_count'] = FieldValue.increment(1);
      } else if (taskType.category === 'side') {
        userUpdateData['stats.task_type_side_count'] = FieldValue.increment(1);
      }

      if(task.currencyAwarded > 0) {
        userUpdateData.currency = FieldValue.increment(task.currencyAwarded);
        userUpdateData.totalCurrencyEarned = FieldValue.increment(task.currencyAwarded);
        userUpdateData['stats.currency_accumulated'] = FieldValue.increment(task.currencyAwarded);
      }
      if(task.honorPointsAwarded > 0) userUpdateData.honorPoints = FieldValue.increment(task.honorPointsAwarded);
      
      if (taskType.titleAwarded) {
        userUpdateData.titles = FieldValue.arrayUnion(taskType.titleAwarded);
      }
      
      // Handle item rewards with stacking logic
      if (taskType.itemAwarded) {
        const itemInfo = allItems.find(i => i.id === taskType.itemAwarded);
        const userItems = userData.items || [];
        const stackableTypes: Item['itemTypeId'][] = ['consumable', 'special', 'stat_boost'];

        if (itemInfo && stackableTypes.includes(itemInfo.itemTypeId)) {
          userUpdateData.items = [...userItems, taskType.itemAwarded];
        } else {
          if (!userItems.includes(taskType.itemAwarded)) {
              userUpdateData.items = FieldValue.arrayUnion(taskType.itemAwarded);
          }
        }
      }

      transaction.update(userRef, userUpdateData);

      // Prepare data for achievement check
      updatedUserDataForCheck = { ...userData };
      if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
      updatedUserDataForCheck.honorPoints = (userData.honorPoints || 0) + task.honorPointsAwarded;
      if (taskType.category === 'main') updatedUserDataForCheck.stats.task_type_main_count = (userData.stats?.task_type_main_count || 0) + 1;
      if (taskType.category === 'side') updatedUserDataForCheck.stats.task_type_side_count = (userData.stats?.task_type_side_count || 0) + 1;
      if (task.currencyAwarded > 0) updatedUserDataForCheck.stats.currency_accumulated = (userData.stats?.currency_accumulated || 0) + task.currencyAwarded;
      if (taskType.titleAwarded) updatedUserDataForCheck.titles.push(taskType.titleAwarded);


      // Update war season score
      if (task.honorPointsAwarded > 0) {
        let factionToContributeTo = 'none';
        
        if (task.userFactionId === 'wanderer') {
            if (task.factionContribution && task.factionContribution !== 'none') {
                factionToContributeTo = task.factionContribution;
            }
        } else if (task.userFactionId === 'yelu' || task.userFactionId === 'association') {
            factionToContributeTo = task.userFactionId;
        }

        if (factionToContributeTo === 'yelu' || factionToContributeTo === 'association') {
            const seasonRef = adminDb.collection('war-seasons').doc('current');
            const seasonUpdate: { [key: string]: any } = { 
                [`${factionToContributeTo}.rawScore`]: FieldValue.increment(task.honorPointsAwarded),
                [`${factionToContributeTo}.activePlayers`]: FieldValue.arrayUnion(task.userId)
            };
            transaction.update(seasonRef, seasonUpdate);
        }
      }

      // Create activity log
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
