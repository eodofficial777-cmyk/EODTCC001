
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { CombatLog } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';


// Use Admin SDK for Firestore
const db = getAdminDb();
// Use Admin SDK for RTDB
const rtdb = getAdminRtdb();


interface ArchiveResult {
    success: boolean;
    message?: string;
    error?: string;
    archivedCount?: number;
    damageStats?: any;
}

export async function archiveAndProcessBattleLogs(battleId: string): Promise<ArchiveResult> {
  try {
    if (!battleId) {
      throw new Error('缺少戰場 ID。');
    }

    const rtdbRef = rtdb.ref(`battle_buffer/${battleId}`);
    const snapshot = await rtdbRef.get();

    if (!snapshot.exists()) {
      return { success: true, message: 'RTDB 緩衝區中沒有待處理的日誌。', archivedCount: 0 };
    }

    const logsData = snapshot.val();
    let archivedCount = 0;
const BATCH_LIMIT = 490; // 留一點餘量給 damageSummary 更新

const damageByUser: { [userId: string]: { totalDamage: number; actionCount: number; roleName: string; factionId: string } } = {};

// 先收集所有 log 資料和統計
const logEntries: { log: CombatLog }[] = [];

for (const key in logsData) {
    const log = logsData[key] as CombatLog;
    logEntries.push({ log });

    if (log.userId) {
        if (!damageByUser[log.userId]) {
            damageByUser[log.userId] = {
                totalDamage: 0,
                actionCount: 0,
                roleName: log.roleName || '未知玩家',
                factionId: log.userOriginalFaction || log.userFaction || 'wanderer',
            };
        }
        if (log.damage && log.damage > 0) {
            damageByUser[log.userId].totalDamage += log.damage;
        }
        damageByUser[log.userId].actionCount += 1;
    }
}

// 分批寫入
for (let i = 0; i < logEntries.length; i += BATCH_LIMIT) {
    const batch = db.batch();
    const chunk = logEntries.slice(i, i + BATCH_LIMIT);

    for (const entry of chunk) {
        const firestoreLogRef = db.collection('combatEncounters').doc(battleId).collection('combatLogs').doc();
        batch.set(firestoreLogRef, {
            ...entry.log,
            id: firestoreLogRef.id,
            timestamp: new Date(entry.log.timestamp),
            archivedAt: FieldValue.serverTimestamp(),
        });
        archivedCount++;
    }

    // 最後一批加上 damageSummary 更新
    if (i + BATCH_LIMIT >= logEntries.length) {
        batch.update(db.collection('combatEncounters').doc(battleId), {
            damageSummary: damageByUser,
        });
    }

    await batch.commit();
}

    // After successful commit to Firestore, clear the RTDB buffer
    await rtdbRef.remove();

    const damageStats = Object.entries(damageByUser).map(([userId, data]) => ({
      userId,
      roleName: data.roleName,
      factionId: data.factionId,
      totalDamage: data.totalDamage,
  })).sort((a, b) => b.totalDamage - a.totalDamage);


    return { 
        success: true, 
        message: `成功封存 ${archivedCount} 條日誌，並已結算傷害統計。`,
        archivedCount,
        damageStats
    };

  } catch (error: any) {
    console.error(`Failed to archive logs for battle ${battleId}:`, error);
    return { success: false, error: error.message || '封存戰鬥日誌時發生未知錯誤。' };
  }
}
