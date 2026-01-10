
'use server';

import { getDatabase, ref, get, remove } from 'firebase/database';
import { getAdminDb } from '@/lib/firebase-admin-config';
import { initializeApp, getApps, App } from 'firebase/app';
import { firebaseConfig } from '@/firebase/config';
import type { CombatLog } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';


// RTDB needs client SDK for now
let app: App;
if (!getApps().length) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApps()[0];
}
const rtdb = getDatabase(app);

// Use Admin SDK for Firestore
const db = getAdminDb();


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

    const rtdbRef = ref(rtdb, `battle_buffer/${battleId}`);
    const snapshot = await get(rtdbRef);

    if (!snapshot.exists()) {
      return { success: true, message: 'RTDB 緩衝區中沒有待處理的日誌。', archivedCount: 0 };
    }

    const logsData = snapshot.val();
    const batch = db.batch();
    let archivedCount = 0;
    
    // Process logs for damage stats
    const damageByUser: { [userId: string]: { damage: number, faction: string, roleName: string } } = {};

    for (const key in logsData) {
      const log = logsData[key] as CombatLog;
      
      // Archive log to Firestore
      const firestoreLogRef = db.collection('combatEncounters').doc(battleId).collection('combatLogs').doc();
      batch.set(firestoreLogRef, {
        ...log,
        id: firestoreLogRef.id,
        timestamp: FieldValue.serverTimestamp(), // Use server timestamp for consistency
      });
      archivedCount++;
      
      // Calculate damage for stats from the data just read from RTDB
      if (log.userId && log.damage && log.damage > 0) {
        if (!damageByUser[log.userId]) {
            // This is the first time we see this user, we might not know their roleName yet.
            // We'll fill it later if possible, or just use ID.
            damageByUser[log.userId] = { damage: 0, faction: log.userFaction, roleName: 'Unknown' };
        }
        damageByUser[log.userId].damage += log.damage;
      }
    }

    await batch.commit();

    // After successful commit to Firestore, clear the RTDB buffer
    await remove(rtdbRef);

    const damageStats = Object.entries(damageByUser).map(([userId, data]) => ({
      userId,
      ...data,
    })).sort((a, b) => b.damage - a.damage);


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
