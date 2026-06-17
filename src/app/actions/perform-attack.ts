
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, CombatEncounter, Monster, ActiveBuff } from '@/lib/types';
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

        // ===== 1. 先扣怪物血（玩家傷害），並更新怒氣 =====
        const txResult = await monsterRtdbRef.transaction((currentHp) => {
          if (currentHp === null || currentHp <= 0) return currentHp;
          return Math.max(0, currentHp - finalPlayerDamage);
      });
      const newMonsterHP = txResult.snapshot.val();
  
      // ===== 2. 累積怒氣值（被攻擊一次 +1，滿門檻則本次反擊觸發並歸零）=====
      let isRageTriggered = false;
      if (targetMonster.rageThreshold && targetMonster.rageThreshold > 0) {
          const rageRef = rtdb.ref(`battle_state/${battleId}/monster_rage/${targetMonsterId}`);
          const rageResult = await rageRef.transaction((currentCount) => {
              const newCount = (currentCount || 0) + 1;
              if (newCount >= targetMonster.rageThreshold!) return 0; // 達標歸零
              return newCount;
          });
          if (rageResult.snapshot.val() === 0) isRageTriggered = true;
      }
  
      // ===== 3. 計算反擊傷害 =====
      let defBuffMultiplier = 1.0;
      (rtdbParticipant.buffs || []).forEach(buff => {
          if (buff.effectType === 'DEF_BUFF') defBuffMultiplier += Number(buff.value);
          if (buff.effectType === 'DEF_DEBUFF') defBuffMultiplier -= Number(buff.value);
      });
      const effectiveDef = Math.round(finalSnapshotStats.def * Math.max(0, defBuffMultiplier));
      const totalDiceDef = (finalSnapshotStats.diceDef || []).reduce((sum, diceString) => sum + parseDice(diceString), 0);
  
      // 3a. 怪物原始攻擊（含浮動骰）
      let monsterRawDamage = parseMonsterAtk(targetMonster.atk);
  
      // 3b. HP 多階段倍率（依攻擊前血量，套用符合條件中最低門檻的倍率）
      let phaseMultiplier = 1;
      let phaseLog = '';
      if (targetMonster.phases && targetMonster.phases.length > 0) {
          const maxHp = targetMonster.originalHp || targetMonster.hp;
          const hpPercent = (currentMonsterHp / maxHp) * 100; // 用攻擊前血量判斷
          // 找出所有已突破的門檻中，門檻值最低的那個（最深的階段）
          const matched = targetMonster.phases
              .filter(p => hpPercent <= p.hpPercent)
              .sort((a, b) => a.hpPercent - b.hpPercent)[0];
          if (matched) {
              phaseMultiplier = matched.multiplier;
              phaseLog = ` ⚠️${targetMonster.name} 已進入 ${matched.hpPercent}% 階段，反擊 x${matched.multiplier}！`;
          }
      }
  
      // 3c. 怒氣倍率
      const rageMultiplier = isRageTriggered ? (targetMonster.rageMultiplier || 2) : 1;
  
      // 3d. 暴擊（先確定加完倍率的傷害，再判定暴擊）
      let critMultiplier = 1;
      let isCrit = false;
      if (targetMonster.critChance && targetMonster.critChance > 0) {
          if (Math.random() * 100 < targetMonster.critChance) {
              isCrit = true;
              critMultiplier = 1 + (targetMonster.critBonus || 0.5);
          }
      }
  
      // 3e. 套用所有倍率後扣除防禦
      const boostedRawDamage = monsterRawDamage * phaseMultiplier * rageMultiplier * critMultiplier;
      const finalMonsterDamage = Math.max(0, Math.round(boostedRawDamage - (effectiveDef + totalDiceDef)));
  
      let newPlayerHp = rtdbParticipant.currentHp - finalMonsterDamage;
  
      // ===== 4. Debuff 反擊（獨立機率判定，掛在玩家身上）=====
      const counterDebuffs: ActiveBuff[] = [];
      let debuffLog = '';
      if (targetMonster.counterDebuff && targetMonster.counterDebuff.chance > 0) {
          const cd = targetMonster.counterDebuff;
          if (Math.random() * 100 < cd.chance) {
              counterDebuffs.push({
                  effectType: cd.debuffType,
                  value: cd.value,
                  duration: cd.duration,
                  turnsLeft: cd.duration,
              });
              const label = cd.debuffType === 'ATK_DEBUFF' ? '攻擊力下降' : '防禦力下降';
              debuffLog = ` 💀 受到「${label} ${Math.round(cd.value * 100)}%」效果！`;
          }
      }
  
      // ===== 5. 更新 Buffs / Cooldowns =====
      const updatedBuffs = [
          ...(rtdbParticipant.buffs || [])
              .map(buff => ({ ...buff, turnsLeft: buff.turnsLeft - 1 }))
              .filter(buff => buff.turnsLeft > 0),
          ...counterDebuffs,
      ];
  
      const updatedCooldowns = { ...(rtdbParticipant.cooldowns || {}) };
      for (const skillId in updatedCooldowns) {
          updatedCooldowns[skillId] = Math.max(0, updatedCooldowns[skillId] - 1);
      }
  
      // ===== 6. 組合 log 訊息 =====
      let logMessage = `${finalRoleName} 對 ${targetMonster.name} 造成 ${finalPlayerDamage} 點傷害，並受到 ${finalMonsterDamage} 點反擊傷害。`;
      if (isCrit) logMessage += ` ★暴擊！`;
      if (isRageTriggered) logMessage += ` ⚡${targetMonster.name} 怒氣爆發 x${rageMultiplier}！`;
      if (phaseLog) logMessage += phaseLog;
      if (debuffLog) logMessage += debuffLog;
  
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
