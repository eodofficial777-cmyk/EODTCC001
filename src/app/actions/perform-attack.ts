
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, CombatEncounter, Monster } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { checkAndAwardAchievements } from './utils/achievement-checker';
import { initializeParticipantInRtdb, calculateStatsFromEquipment } from './utils/battle-utils';
import { getGameData } from './get-game-data';

interface PerformAttackPayload {
  userId: string;
  battleId: string;
  targetMonsterId: string;
}

export interface PerformAttackResult {
    success: boolean;
    error?: string;
    logMessage?: string;
    monsterDamage?: number;
    playerDamage?: number;
    unlockedTitles?: string[];
}

const BATTLE_COOLDOWN_SECONDS = 20;

function parseDice(diceNotation: string): number {
  if (!diceNotation || typeof diceNotation !== 'string' || !diceNotation.toLowerCase().includes('d')) return 0;
  
  const [numDiceStr, numSidesStr] = diceNotation.toLowerCase().split('d');
  const numDice = parseInt(numDiceStr, 10) || 1;
  const numSides = parseInt(numSidesStr, 10);
  
  if (isNaN(numDice) || isNaN(numSides) || numDice <= 0 || numSides <= 0) return 0;
  
  let total = 0;
  for (let i = 0; i < numDice; i++) {
    total += Math.floor(Math.random() * numSides) + 1;
  }
  return total;
}

function parseMonsterAtk(atkString: string | undefined): number {
  if(!atkString) return 0;
  
  const parts = atkString.split('+');
  let totalAtk = parseInt(parts[0], 10) || 0;

  if (parts[1]) {
    totalAtk += parseDice(parts[1]);
  }
  return totalAtk;
}


export async function performAttack(payload: PerformAttackPayload): Promise<PerformAttackResult> {
  const { userId, battleId, targetMonsterId } = payload;
  if (!userId || !battleId || !targetMonsterId) {
    return { success: false, error: '缺少必要的戰鬥資訊。' };
  }

  const db = getAdminDb();
  const rtdb = getAdminRtdb();
  
  let updatedUserDataForCheck: User | null = null;

  try {
    const participantRtdbRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    const monsterRtdbRef = rtdb.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);

    // Read necessary docs
    const [userSnap, battleSnap, monsterHpSnap] = await Promise.all([
        db.collection('users').doc(userId).get(),
        db.collection('combatEncounters').doc(battleId).get(),
        monsterRtdbRef.get()
    ]);
    
    if (!userSnap.exists) throw new Error('找不到您的角色資料。');
    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');

    const user = userSnap.data() as User;
    const battle = battleSnap.data() as CombatEncounter;

    const { data: gameData, error: gameDataError } = await getGameData({ factionId: user.factionId, raceId: user.raceId });
    if (gameDataError) throw new Error(gameDataError);
    const allItems = gameData?.items || [];
    const playerSkills = gameData?.skills || [];
    
    // Initialize & get RTDB state
    const rtdbParticipant = await initializeParticipantInRtdb(battleId, userId, user, battle, allItems, playerSkills);
    console.log('[DEBUG] rtdbParticipant.currentHp:', rtdbParticipant.currentHp, 'isLocked:', rtdbParticipant.isLocked);

    const finalRoleName = rtdbParticipant.roleName || user.roleName || '未知玩家';
    const finalFactionId = rtdbParticipant.factionId || user.factionId || 'wanderer';
    const originalFactionId = user.factionId || 'wanderer';

    if (!rtdbParticipant.roleName || !rtdbParticipant.factionId) {
        console.log(`[Auto-Fix] 修復玩家 ${userId} 的 RTDB 資料: ${finalRoleName} / ${finalFactionId}`);
        await participantRtdbRef.update({
            roleName: finalRoleName,
            factionId: finalFactionId
        });
        rtdbParticipant.roleName = finalRoleName;
        rtdbParticipant.factionId = finalFactionId;
    }

    const now = new Date();
    
    // Pre-action checks
    if (user.lastBattleActionTime) {
      const lastActionDate = user.lastBattleActionTime.toDate();
      const secondsSinceLastAction = (now.getTime() - lastActionDate.getTime()) / 1000;
      if (secondsSinceLastAction < BATTLE_COOLDOWN_SECONDS) {
        const remaining = Math.ceil(BATTLE_COOLDOWN_SECONDS - secondsSinceLastAction);
        throw new Error(`行動冷卻中... 請等待 ${remaining} 秒。`);
      }
    }
    
    if (battle.status !== 'active') throw new Error('戰場目前不是戰鬥狀態。');
    if (rtdbParticipant.currentHp <= 0) throw new Error('您的HP已歸零，無法行動。');

    const targetMonsterIndex = battle.monsters.findIndex(m => m.monsterId === targetMonsterId);
    if (targetMonsterIndex === -1) throw new Error('找不到指定的目標。');
    const targetMonster = { ...battle.monsters[targetMonsterIndex] };
    const currentMonsterHp = monsterHpSnap.exists() ? monsterHpSnap.val() : targetMonster.hp;
    if (currentMonsterHp <= 0) throw new Error('目標已經被擊敗了。');
    
    const hpBeforeAttack = rtdbParticipant.currentHp;
    
    // First Action Logic & Stat Snapshot
    let finalSnapshotStats = rtdbParticipant.snapshotStats;
    const isFirstAction = !rtdbParticipant.isLocked;

    if (isFirstAction) {
        const equippedItemIds = battle.participants?.[userId]?.equippedItems || [];
        const snapshotStats = await calculateStatsFromEquipment(user, equippedItemIds, allItems);
        
        finalSnapshotStats = snapshotStats;
        if (rtdbParticipant.currentHp === undefined) {
          rtdbParticipant.currentHp = snapshotStats.maxHp;
        }
    }
    
    if (!finalSnapshotStats) {
        throw new Error("Participant stats snapshot not found. This indicates an error in the first action logic.");
    }

    // Damage Calculation using Snapshot Stats
    let atkMultiplier = 1.0;
    (rtdbParticipant.buffs || []).forEach(buff => {
        if (buff.effectType === 'ATK_BUFF') atkMultiplier += Number(buff.value);
        if (buff.effectType === 'ATK_DEBUFF') atkMultiplier -= Number(buff.value);
    });
    
    const totalDiceDamage = (finalSnapshotStats.diceAtk || []).reduce((sum, diceString) => sum + parseDice(diceString), 0);
    const finalPlayerDamage = Math.round((finalSnapshotStats.atk + totalDiceDamage) * Math.max(0, atkMultiplier));

    // Incoming Damage Calculation
    let incomingDamageMultiplier = 1.0;
    (rtdbParticipant.buffs || []).forEach(buff => {
        if (buff.effectType === 'DEF_BUFF') incomingDamageMultiplier -= Number(buff.value);
        if (buff.effectType === 'DEF_DEBUFF') incomingDamageMultiplier += Number(buff.value);
    });

    const totalDiceDef = (finalSnapshotStats.diceDef || []).reduce((sum, diceString) => sum + parseDice(diceString), 0);
    const monsterRawDamage = parseMonsterAtk(targetMonster.atk);
    const finalMonsterDamage = Math.round(Math.max(0, monsterRawDamage - (finalSnapshotStats.def + totalDiceDef)) * Math.max(0, incomingDamageMultiplier));
    
    let newPlayerHp = rtdbParticipant.currentHp - finalMonsterDamage;

    // Update Buffs and Cooldowns
    const updatedBuffs = (rtdbParticipant.buffs || [])
        .map(buff => ({ ...buff, turnsLeft: buff.turnsLeft - 1 }))
        .filter(buff => buff.turnsLeft > 0);
        
    const updatedCooldowns = { ...(rtdbParticipant.cooldowns || {}) };
    for (const skillId in updatedCooldowns) {
        updatedCooldowns[skillId] = Math.max(0, updatedCooldowns[skillId] - 1);
    }
    
    // Prepare updates
    const logMessage = `${finalRoleName} 對 ${targetMonster.name} 造成 ${finalPlayerDamage} 點傷害，並受到 ${finalMonsterDamage} 點反擊傷害。`;

    const updates: Record<string, any> = {
      'currentHp': newPlayerHp,
      'buffs': updatedBuffs,
      'cooldowns': updatedCooldowns,
    };
    
    if (isFirstAction) {
      updates['isLocked'] = true;
      updates['snapshotStats'] = finalSnapshotStats;
    }

    await participantRtdbRef.update(updates);
    const txResult = await monsterRtdbRef.transaction((currentHp) => {
        if (currentHp === null || currentHp <= 0) return currentHp;
        return Math.max(0, currentHp - finalPlayerDamage);
  });
    const newMonsterHP = txResult.snapshot.val();
    
    // Log entry for RTDB buffer
    const logEntry = {
       encounterId: battleId,
       userId: userId,
       userFaction: finalFactionId,
       userOriginalFaction: originalFactionId,
       roleName: finalRoleName,
       logData: logMessage,
       timestamp: new Date().toISOString(),
       turn: battle.turn, 
       type: 'player_attack',
       damage: finalPlayerDamage,
    };
    await rtdb.ref(`battle_buffer/${battleId}`).push(logEntry);
    
    // Update user stats in Firestore (non-blocking is fine here)
    const userUpdateData: { [key: string]: any } = {
      'stats.combat_total_damage': FieldValue.increment(finalPlayerDamage),
      'stats.combat_action_count': FieldValue.increment(1),
      lastBattleActionTime: FieldValue.serverTimestamp(),
      battleLock: battle.id,
    };
    if (user.lastParticipatedBattleId !== battleId) {
      userUpdateData['stats.combat_participation_count'] = FieldValue.increment(1);
      userUpdateData.lastParticipatedBattleId = battleId;
    }
    if (hpBeforeAttack > 0 && newPlayerHp <= 0) { 
      userUpdateData['stats.combat_death_count'] = FieldValue.increment(1);
    }
    
    const isNaked = !user.equipment || user.equipment.length === 0;
    if (isNaked) {
      userUpdateData['stats.combat_naked_damage'] = FieldValue.increment(finalPlayerDamage);
    }

    await db.collection('users').doc(userId).update(userUpdateData);
    
    // Prepare data for achievement check
    updatedUserDataForCheck = { ...user };
    if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
    updatedUserDataForCheck.stats.combat_total_damage = (user.stats?.combat_total_damage || 0) + finalPlayerDamage;
    updatedUserDataForCheck.stats.combat_action_count = (user.stats?.combat_action_count || 0) + 1;
    if (user.lastParticipatedBattleId !== battleId) {
      updatedUserDataForCheck.stats.combat_participation_count = (user.stats?.combat_participation_count || 0) + 1;
    }
     if (hpBeforeAttack > 0 && newPlayerHp <= 0) {
      updatedUserDataForCheck.stats.combat_death_count = (user.stats?.combat_death_count || 0) + 1;
    }
    if (isNaked) {
        updatedUserDataForCheck.stats.combat_naked_damage = (user.stats?.combat_naked_damage || 0) + finalPlayerDamage;
    }
    
    const unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    
    return { success: true, logMessage, playerDamage: finalMonsterDamage, monsterDamage: finalPlayerDamage, unlockedTitles };
  } catch (error: any) {
    console.error('Attack failed:', error);
    return { success: false, error: error.message || '攻擊時發生未知錯誤。', logMessage: '攻擊發生錯誤' };
  }
}
