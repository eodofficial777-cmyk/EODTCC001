

'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task } from '@/lib/types';
import { firestore } from 'firebase-admin';
import { DocumentSnapshot } from 'firebase-admin/firestore';

export interface FactionLog {
    id: string;
    userName: string;
    taskName: string;
    honorPointsAwarded: number;
    submissionDate: string;
}

interface GetLogsPayload {
    factionId: 'yelu' | 'association';
    limit?: number;
    lastVisibleId?: string | null;
}

export async function getFactionScoreLogs(payload: GetLogsPayload): Promise<{ logs: FactionLog[], lastDocId: string | null, error?: string }> {
  const { factionId, limit = 10, lastVisibleId = null } = payload;

  try {
    const db = getAdminDb();

    // 1. Get the start date of the current season
    const seasonDoc = await db.collection('war-seasons').doc('current').get();
    if (!seasonDoc.exists) {
        return { logs: [], lastDocId: null, error: '找不到當前賽季資料。' };
    }
    const seasonData = seasonDoc.data();
    const startDate = seasonData?.startDate;
    
    // This query requires a composite index. 
    // The error handler below will provide instructions to create it.
    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks')
        .where('scoreContributionTo', '==', factionId)
        .where('status', '==', 'approved');

    // 2. Add the date constraint if it exists
    if (startDate) {
        tasksQuery = tasksQuery.where('submissionDate', '>=', startDate);
    }
        
    tasksQuery = tasksQuery.orderBy('submissionDate', 'desc');

    if (lastVisibleId) {
        const lastVisibleDoc = await db.collection('tasks').doc(lastVisibleId).get();
        if (lastVisibleDoc.exists) {
            tasksQuery = tasksQuery.startAfter(lastVisibleDoc);
        }
    }
    
    tasksQuery = tasksQuery.limit(limit);

    const tasksSnapshot = await tasksQuery.get();

    if (tasksSnapshot.empty) {
      return { logs: [], lastDocId: null };
    }
    
    const taskTypeIds = [...new Set(tasksSnapshot.docs.map(doc => doc.data().taskTypeId))];
    const taskTypesMap = new Map<string, string>();
    if (taskTypeIds.length > 0) {
        // Fetch all needed task types in one go using the document ID
        const taskTypesSnapshot = await db.collection('taskTypes').where(firestore.FieldPath.documentId(), 'in', taskTypeIds).get();
        taskTypesSnapshot.forEach(doc => {
            taskTypesMap.set(doc.id, doc.data().name);
        });
    }

    const logs: FactionLog[] = tasksSnapshot.docs.map(doc => {
        const task = doc.data() as Task;
        return {
            id: doc.id,
            userName: task.userName,
            taskName: taskTypesMap.get(task.taskTypeId) || '未知任務',
            honorPointsAwarded: task.honorPointsAwarded,
            submissionDate: task.submissionDate.toDate().toISOString(),
        }
    });

    const lastDoc = tasksSnapshot.docs[tasksSnapshot.docs.length - 1];
    const newLastDocId = logs.length === limit ? lastDoc?.id || null : null;

    return { logs, lastDocId: newLastDocId };

  } catch (error: any) {
    console.error('Error fetching faction score logs:', error);
    if (error.code === 'failed-precondition' && error.message.includes('index')) {
        const urlMatch = error.message.match(/(https?:\/\/[^\s]+)/);
        const indexCreationUrl = urlMatch ? urlMatch[0] : '您的 Firebase 控制台';
        
        const manualSteps = `您可以透過以下兩種方式解決：

方法一 (建議):
點擊 Firebase 自動生成的連結，然後在開啟的頁面中按下「建立索引」。
連結: ${indexCreationUrl}

方法二 (手動建立):
1. 前往 Firebase 控制台 -> Firestore Database -> 索引 (Indexes) 分頁。
2. 點擊「新增索引」。
3. 集合 ID:  **tasks**
4. 要索引的欄位:
   - 欄位 1:  **scoreContributionTo** (升冪 Ascending)
   - 欄位 2:  **status** (升冪 Ascending)
   - 欄位 3:  **submissionDate** (降冪 Descending)
5. 查詢範圍:  **集合 (Collection)**
6. 點擊「建立」。

索引建立需要幾分鐘時間。完成後請重新整理此頁面。`;
        
        return {
            logs: [],
            lastDocId: null,
            error: `查詢失敗：資料庫缺少必要的複合索引。\n\n${manualSteps}`
        };
    }
    return { logs: [], lastDocId: null, error: `無法獲取貢獻紀錄：${error.message}` };
  }
}
