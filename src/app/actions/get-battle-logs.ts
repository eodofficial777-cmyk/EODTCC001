
'use server';

import { initAdmin } from '@/lib/firebase-admin-config';
import type { CombatLog } from '@/lib/types';

const admin = require('firebase-admin');

export async function getBattleLogs(
  battleId: string
): Promise<{ logs?: CombatLog[]; error?: string }> {
  try {
    initAdmin();
    const db = admin.firestore();

    if (!battleId) {
      throw new Error('缺少戰場 ID。');
    }

    const logsQuery = db.collection(`combatEncounters/${battleId}/combatLogs`)
      .orderBy('timestamp', 'asc');
      
    const snapshot = await logsQuery.get();

    if (snapshot.empty) {
      return { logs: [] };
    }

    const logs = snapshot.docs.map((doc: any) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        timestamp: data.timestamp?.toDate().toISOString() || new Date().toISOString(),
      } as CombatLog;
    });

    return { logs };
  } catch (error: any) {
    console.error(`Error fetching logs for battle ${battleId} with Admin SDK:`, error);
    return { error: error.message || '無法獲取戰鬥紀錄。' };
  }
}
