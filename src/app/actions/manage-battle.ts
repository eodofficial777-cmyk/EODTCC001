
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { CombatEncounter, Monster, EndOfBattleRewards, User } from '@/lib/types';
import { randomUUID } from 'crypto';
import { distributeRewards } from './distribute-rewards';
import { archiveAndProcessBattleLogs } from './archive-battle-logs';
import { revalidatePath } from 'next/cache';

interface CreateBattlePayload {
  name: string;
  monsters: Omit<Monster, 'originalHp' | 'monsterId'>[];
  rewards: EndOfBattleRewards;
}

export async function createBattle(payload: CreateBattlePayload): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const rtdb = getAdminRtdb(); // Get RTDB instance
    const { name, monsters, rewards } = payload;
    const now = new Date();
    const prepTimeMinutes = 30;
    const preparationEndTime = new Date(now.getTime() + prepTimeMinutes * 60000);

    const newBattleRef = db.collection('combatEncounters').doc();
    const battleId = newBattleRef.id;
    
    const processedMonsters: Monster[] = monsters.map(m => ({
        ...m,
        monsterId: randomUUID(),
        originalHp: m.hp,
    }));

    const newBattle: Omit<CombatEncounter, 'startTime' | 'preparationEndTime' | 'endTime'> & { startTime: FieldValue, preparationEndTime: Timestamp } = {
      id: battleId,
      name,
      status: 'preparing',
      startTime: FieldValue.serverTimestamp(),
      preparationEndTime: Timestamp.fromDate(preparationEndTime),
      monsters: processedMonsters,
      turn: 0,
      endOfBattleRewards: rewards,
    };

    await newBattleRef.set(newBattle);
    
    const rtdbMonsterState: { [monsterId: string]: number } = {};
    processedMonsters.forEach(m => {
        rtdbMonsterState[m.monsterId] = m.hp;
    });
    const rtdbStateRef = rtdb.ref(`battle_state/${battleId}/monsters`);
    await rtdbStateRef.set(rtdbMonsterState);

    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to create battle with Admin SDK:', error);
    return { success: false, error: error.message || '開啟戰場失敗。' };
  }
}

export async function startBattle(battleId: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (!battleId) throw new Error('缺少戰場 ID。');
    
    const db = getAdminDb();
    const battleRef = db.collection('combatEncounters').doc(battleId);
    await battleRef.update({ status: 'active' });
    
    revalidatePath('/dashboard/admin');

    return { success: true };
  } catch (error: any) {
    console.error('Failed to start battle with Admin SDK:', error);
    return { success: false, error: error.message || '開始戰場失敗。' };
  }
}

export async function endBattle(battleId: string): Promise<{ success: boolean; error?: string; message?: string }> {
  try {
    if (!battleId) throw new Error('缺少戰場 ID。');

    const db = getAdminDb();
    const rtdb = getAdminRtdb();
    const battleRef = db.collection('combatEncounters').doc(battleId);
    const battleSnap = await battleRef.get();

    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');
    
    const battleData = battleSnap.data() as CombatEncounter;
    
    if (battleData.status === 'ended' || battleData.status === 'closed') {
      return { success: false, error: '戰場已經結束。' };
    }

    await battleRef.update({ status: 'ended', endTime: FieldValue.serverTimestamp() });

    const archiveResult = await archiveAndProcessBattleLogs(battleId);
    if (!archiveResult.success) {
        console.warn(`Warning: Battle ${battleId} was ended, but log archival failed: ${archiveResult.error}`);
    }
    
    const rtdbStateRef = rtdb.ref(`battle_state/${battleId}`);
    await rtdbStateRef.remove();

    const participants = Object.keys(battleData.participants || {});
    if (participants.length > 0) {
        const batch = db.batch();
        participants.forEach(userId => {
            const userRef = db.collection('users').doc(userId);
            const participantData = battleData.participants?.[userId];
            const updates: { [key: string]: any } = {
                participatedBattleIds: FieldValue.arrayUnion(battleId),
                battleLock: FieldValue.delete(),
            };
            if (participantData && participantData.hp <= 0) {
                updates['stats.combat_death_count'] = FieldValue.increment(1);
            }
            batch.update(userRef, updates);
        });
        await batch.commit();
    }

    const rewards = battleData.endOfBattleRewards;
    let mainRewardMessage = '戰場已結束，沒有設定獎勵或無人參與。';

    if (rewards && participants.length > 0) {
      const distributionResult = await distributeRewards({
        targetUserIds: participants,
        rewards: {
          honorPoints: rewards.honorPoints,
          currency: rewards.currency,
          itemId: rewards.itemId,
          titleId: rewards.titleId,
          logMessage: rewards.logMessage || `參與戰役「${battleData.name}」獎勵`,
        },
      });
      if (distributionResult.error) {
        throw new Error(`戰場已結束，但主要獎勵發放失敗：${distributionResult.error}`);
      }
      mainRewardMessage = `戰場已結束，並已向 ${distributionResult.processedCount} 位玩家發放主要獎勵。`;
    }

    const finalMessage = [mainRewardMessage, archiveResult.message].filter(Boolean).join('\n');
    revalidatePath('/dashboard/admin');
    return { success: true, message: finalMessage };

  } catch (error: any) {
    console.error('Failed to end battle with Admin SDK:', error);
    return { success: false, error: error.message || '結束戰場失敗。' };
  }
}

export async function addMonstersToBattle(battleId: string, monstersData: Omit<Monster, 'originalHp' | 'monsterId'>[]): Promise<{ success: boolean; error?: string }> {
    try {
        if (!battleId) throw new Error('缺少戰場 ID。');
        if (!monstersData || monstersData.length === 0) throw new Error('缺少災獸資料。');

        const db = getAdminDb();
        const rtdb = getAdminRtdb();
        const battleRef = db.collection('combatEncounters').doc(battleId);
        
        const newMonsters: Monster[] = monstersData.map(monsterData => ({
            ...monsterData,
            monsterId: randomUUID(),
            originalHp: monsterData.hp,
        }));

        await battleRef.update({
            monsters: FieldValue.arrayUnion(...newMonsters)
        });
        
        const rtdbUpdates: { [key: string]: number } = {};
        newMonsters.forEach(m => {
            rtdbUpdates[`battle_state/${battleId}/monsters/${m.monsterId}`] = m.hp;
        });
        await rtdb.ref().update(rtdbUpdates);

        revalidatePath('/dashboard/admin');
        return { success: true };
    } catch (error: any) {
        console.error('Failed to add monsters to battle with Admin SDK:', error);
        return { success: false, error: error.message || '增加災獸失敗。' };
    }
}
