
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { TaskType, User } from '@/lib/types';
import { checkAndAwardAchievements } from './utils/achievement-checker';


interface SubmitTaskPayload {
  userId: string;
  userName: string;
  userFactionId: string;
  taskTypeId: string;
  submissionUrl: string;
  title: string;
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
  
  if (!userId || !taskTypeId || !submissionUrl || !title) {
    return { error: '缺少必要的提交資訊。' };
  }
  
  let updatedUserDataForCheck: User | null = null;

  try {
    const adminDb = getAdminDb();
    const userRef = adminDb.collection('users').doc(userId);

    await adminDb.runTransaction(async (transaction) => {
      const taskTypeRef = adminDb.collection('taskTypes').doc(taskTypeId);
      const seasonRef = adminDb.collection('war-seasons').doc('current');
      
      const duplicateUrlQuery = adminDb.collection('tasks').where('submissionUrl', '==', submissionUrl);
      
      const [userDoc, taskTypeSnap, duplicateSnapshot] = await Promise.all([
        transaction.get(userRef),
        transaction.get(taskTypeRef),
        duplicateUrlQuery.get() // Run query outside transaction or accept eventual consistency
      ]);

      if (!duplicateSnapshot.empty) {
        throw new Error('這個噗浪網址已經被提交過了。');
      }
      
      if (!userDoc.exists) {
        throw new Error('找不到使用者資料');
      }
      
      if (!taskTypeSnap.exists) {
        throw new Error('無效的任務類型');
      }

      const taskType = taskTypeSnap.data() as TaskType;
      const userData = userDoc.data() as User;
      const existingTasks = userData.tasks || [];
      
      // Ensure single submission tasks are only submitted once
      if (taskType.singleSubmission && existingTasks.some((t: any) => t.taskTypeId === taskTypeId)) {
          throw new Error('您已經提交過此類型的任務。');
      }
      
      const newTaskRef = adminDb.collection('tasks').doc();
      const newTaskDataForUser = { taskId: newTaskRef.id, taskTypeId: taskTypeId };

      transaction.set(newTaskRef, {
        id: newTaskRef.id,
        userId,
        userName,
        userFactionId,
        taskTypeId,
        title,
        submissionUrl,
        honorPointsAwarded: taskType.honorPoints,
        currencyAwarded: taskType.currency,
        submissionDate: FieldValue.serverTimestamp(),
        status: taskType.requiresApproval ? 'pending' : 'approved',
        factionContribution: factionContribution || null,
      });
      
      let honorToAward = 0;
      let currencyToAward = 0;
      if (!taskType.requiresApproval) {
        honorToAward = taskType.honorPoints;
        currencyToAward = taskType.currency;
      }

      const userUpdateData: { [key: string]: any } = {
        tasks: FieldValue.arrayUnion(newTaskDataForUser),
        'statistics.task_submitted_count': FieldValue.increment(1),
      };

      if (taskType.category === 'main') {
        userUpdateData['statistics.task_type_main_count'] = FieldValue.increment(1);
      } else if (taskType.category === 'side') {
        userUpdateData['statistics.task_type_side_count'] = FieldValue.increment(1);
      }

      if (currencyToAward > 0) {
        userUpdateData.currency = FieldValue.increment(currencyToAward);
        userUpdateData.totalCurrencyEarned = FieldValue.increment(currencyToAward);
        userUpdateData['statistics.currency_accumulated'] = FieldValue.increment(currencyToAward);
      }
      if (honorToAward > 0) {
        userUpdateData.honorPoints = FieldValue.increment(honorToAward);
        userUpdateData['statistics.honor_points'] = FieldValue.increment(honorToAward);
      }
      if (!taskType.requiresApproval && taskType.titleAwarded) {
          userUpdateData.titles = FieldValue.arrayUnion(taskType.titleAwarded);
      }
      if (!taskType.requiresApproval && taskType.itemAwarded) {
          userUpdateData.items = FieldValue.arrayUnion(taskType.itemAwarded);
      }

      transaction.update(userRef, userUpdateData);
      
      // Prepare data for achievement check after transaction
      updatedUserDataForCheck = { ...userData };
      if (!updatedUserDataForCheck.statistics) updatedUserDataForCheck.statistics = {};
      updatedUserDataForCheck.statistics.task_submitted_count = (updatedUserDataForCheck.statistics.task_submitted_count || 0) + 1;

      if (taskType.category === 'main') updatedUserDataForCheck.statistics.task_type_main_count = (updatedUserDataForCheck.statistics.task_type_main_count || 0) + 1;
      else if (taskType.category === 'side') updatedUserDataForCheck.statistics.task_type_side_count = (updatedUserDataForCheck.statistics.task_type_side_count || 0) + 1;
      
      if (currencyToAward > 0) updatedUserDataForCheck.statistics.currency_accumulated = (updatedUserDataForCheck.statistics.currency_accumulated || 0) + currencyToAward;
      if (honorToAward > 0) updatedUserDataForCheck.statistics.honor_points = (updatedUserDataForCheck.statistics.honor_points || 0) + honorToAward;
      if (!taskType.requiresApproval && taskType.titleAwarded) updatedUserDataForCheck.titles.push(taskType.titleAwarded);

      if (honorToAward > 0) {
        let factionToContributeTo = 'none';
        if (userFactionId === 'wanderer') {
            if (factionContribution && factionContribution !== 'none') {
                factionToContributeTo = factionContribution;
            }
        } else {
            factionToContributeTo = userFactionId;
        }

        if (factionToContributeTo === 'yelu' || factionToContributeTo === 'association') {
            const seasonUpdate: { [key: string]: any } = { 
                [`${factionToContributeTo}.rawScore`]: FieldValue.increment(honorToAward) 
            };
            if (userFactionId !== 'wanderer' && userId) {
                 seasonUpdate[`${factionToContributeTo}.activePlayers`] = FieldValue.arrayUnion(userId);
            }
            transaction.update(seasonRef, seasonUpdate);
        }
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
