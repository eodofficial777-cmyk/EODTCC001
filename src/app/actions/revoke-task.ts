'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import type { Task, TaskType, User } from '@/lib/types';
import { revalidatePath } from 'next/cache';

interface RevokeTaskPayload {
  taskId: string;
  reason: string;
}

export async function revokeTaskSubmission(payload: RevokeTaskPayload): Promise<{ success: boolean; error?: string }> {
  const { taskId, reason } = payload;
  
  if (!taskId || !reason) {
    return { success: false, error: '缺少任務 ID 或撤回原因。' };
  }
  
  const db = getAdminDb();
  const taskRef = db.collection('tasks').doc(taskId);

  try {
    await db.runTransaction(async (transaction) => {
      // ========== ALL READS FIRST ==========
      const taskSnap = await transaction.get(taskRef);
      if (!taskSnap.exists) throw new Error('找不到指定的任務提交。');

      const task = taskSnap.data() as Task;
      if (task.status !== 'approved') {
        throw new Error(`此任務的狀態為「${task.status}」，無法執行撤回。只有「已通過」的任務可以被撤回。`);
      }
      
      const userRef = db.collection('users').doc(task.userId);
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists) throw new Error(`找不到提交任務的使用者 (ID: ${task.userId})`);
      const user = userSnap.data() as User;

      const taskTypeRef = db.collection('taskTypes').doc(task.taskTypeId);
      const taskTypeSnap = await transaction.get(taskTypeRef);
      if (!taskTypeSnap.exists) throw new Error(`找不到任務類型 (ID: ${task.taskTypeId})`);
      const taskType = taskTypeSnap.data() as TaskType;

      const seasonRef = db.collection('war-seasons').doc('current');
      const seasonSnap = await transaction.get(seasonRef);
      const seasonData = seasonSnap.data();

      // ========== ALL WRITES BELOW ==========

      // 1. Update task status and add admin comment
      transaction.update(taskRef, { 
        status: 'revoked',
        adminComment: `由管理員撤回，原因：${reason}`,
        revokedAt: FieldValue.serverTimestamp()
      });

      // 2. Prepare user data rollback
      const userUpdateData: { [key: string]: any } = {};
      if (task.currencyAwarded > 0) {
        userUpdateData.currency = FieldValue.increment(-task.currencyAwarded);
      }
      if (task.honorPointsAwarded > 0) {
        userUpdateData.honorPoints = FieldValue.increment(-task.honorPointsAwarded);
      }
      
      const allItemsToRevoke: string[] = [
          ...(taskType.itemsAwarded || []),
          ...(taskType.itemAwarded && !taskType.itemsAwarded?.includes(taskType.itemAwarded) ? [taskType.itemAwarded] : []),
      ];

      if (allItemsToRevoke.length > 0) {
          const newItems = [...user.items];
          allItemsToRevoke.forEach(itemId => {
              const itemIndex = newItems.indexOf(itemId);
              if (itemIndex > -1) {
                  newItems.splice(itemIndex, 1);
              }
          });
          userUpdateData.items = newItems;
      }
      
      const newTitles = [...user.titles];
      if (taskType.titleAwarded) {
        const titleIndex = newTitles.indexOf(taskType.titleAwarded);
        if (titleIndex > -1) {
          newTitles.splice(titleIndex, 1);
          userUpdateData.titles = newTitles;
        }
      }

      // 從玩家的 tasks 陣列中移除，解除 singleSubmission / exclusiveGroup 鎖定
      transaction.update(userRef, {
        ...userUpdateData,
        tasks: FieldValue.arrayRemove({ taskId: taskId, taskTypeId: task.taskTypeId })
      });

      // 3. Rollback war season score (only if task belongs to current season)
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
            const seasonStartDate = seasonData?.startDate?.toDate?.() || new Date(0);
            const taskSubmitDate = task.submissionDate?.toDate?.() || new Date(0);

            if (taskSubmitDate >= seasonStartDate) {
                transaction.update(seasonRef, { 
                    [`${factionToContributeTo}.rawScore`]: FieldValue.increment(-task.honorPointsAwarded),
                });
            }
            // 上期任務不扣分，分數已歸檔，不影響當期
        }
      }

      // 4. Create activity log for the user
      const activityLogRef = db.collection(`users/${task.userId}/activityLogs`).doc();
      const changeDescription = `-${task.honorPointsAwarded} 榮譽, -${task.currencyAwarded} 貨幣`;
      transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: task.userId,
        timestamp: FieldValue.serverTimestamp(),
        description: `任務「${taskType.name}」提交被管理員撤回。原因：${reason}`,
        change: changeDescription
      });
    });

    revalidatePath('/dashboard/admin');
    revalidatePath('/dashboard/missions');
    return { success: true };
  } catch (error: any) {
    console.error('Task revocation failed:', error);
    return { success: false, error: error.message || '撤回任務失敗。' };
  }
}