
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { CombatLog } from '@/lib/types';

interface GetBattleLogsResult {
  logs: CombatLog[];
  lastDocId?: string | null;
  error?: string;
}

export async function getBattleLogs(
  battleId: string, 
  pageSize: number = 50,
  lastDocId: string | null = null,
  filterUserId: string | null = null
): Promise<GetBattleLogsResult> {
  try {
    const db = getAdminDb();
    if (!battleId) {
      return { logs: [], error: '缺少戰場 ID。' };
    }

    const logsRef = db.collection(`combatEncounters/${battleId}/combatLogs`);
    let q: FirebaseFirestore.Query = logsRef
        .orderBy('timestamp', 'desc')
        .limit(pageSize);

        if (filterUserId) {
          console.log('Filtering by userId:', filterUserId);
          q = q.where('userId', '==', filterUserId);
        }

    if (lastDocId) {
      const lastDocSnap = await logsRef.doc(lastDocId).get();
      if (lastDocSnap.exists) {
        q = q.startAfter(lastDocSnap);
      }
    }

    const snapshot = await q.get();
    
    const logs: CombatLog[] = snapshot.docs.map(doc => {
      const data = doc.data();
      let ts: string;
      try {
        ts = data.timestamp?.toDate?.()?.toISOString?.() 
          || (typeof data.timestamp === 'string' ? data.timestamp : null)
          || data.originalTimestamp 
          || new Date().toISOString();
      } catch {
        ts = data.originalTimestamp || new Date().toISOString();
      }
      
      return {
        id: doc.id,
        ...data,
        timestamp: ts,
        archivedAt: data.archivedAt?.toDate?.()?.toISOString?.() || null,
        originalTimestamp: data.originalTimestamp || null,
      } as CombatLog;
    });

    const nextCursor = snapshot.docs.length === pageSize ? snapshot.docs[snapshot.docs.length - 1].id : null;

    return { 
        logs, 
        lastDocId: nextCursor 
    };

  } catch (error: any) {
    console.error('Error fetching battle logs:', error);
    return { logs: [], error: `讀取失敗: ${error.code || ''} ${error.message || '未知錯誤'}` };
  }
}
