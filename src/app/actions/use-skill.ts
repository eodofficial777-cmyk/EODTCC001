
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, CombatEncounter, Skill, ActiveBuff, CombatEffect, RtdbParticipant } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { checkAndAwardAchievements } from './utils/achievement-checker';
import { initializeParticipantInRtdb, calculateStatsFromEquipment } from './utils/battle-utils';
import { getGameData } from './get-game-data';

const BATTLE_COOLDOWN_SECONDS = 20;

function rollDice(diceExpression: string): number {
    if (!diceExpression || typeof diceExpression !== 'string' || !diceExpression.toUpperCase().includes('D')) return 0;
    const parts = diceExpression.toUpperCase().split('D');
    if (parts.length !== 2) return 0;
    const count = parseInt(parts[0]) || 1;
    const sides = parseInt(parts[1]);

    if (isNaN(count) || isNaN(sides) || count <= 0 || sides <= 0) return 0;

    let total = 0;
    for (let i = 0; i < count; i++) {
        total += Math.floor(Math.random() * sides) + 1;
    }
    return total;
}

function formatEffectLog(effect: CombatEffect): string {
    const { effectType, value, duration } = effect;
    let description = '';

    switch (effectType) {
        case 'HEAL':
            description = `恢復了 ${value} 點 HP`;
            break;
        case 'COST':
            description = `消耗了 ${value} 點 HP`;
            break;
        case 'ATK_BUFF':
            description = `攻擊力提升了 ${Number(value) * 100}%`;
            break;
        case 'DEF_BUFF':
            description = `受到的傷害減少了 ${Number(value) * 100}%`;
            break;
        case 'ATK_DEBUFF':
            description = `攻擊力降低了 ${Number(value) * 100}%`;
            break;
        case 'DEF_DEBUFF':
            description = `受到的傷害增加了 ${Number(value) * 100}%`;
            break;
        default:
            return '獲得了一個未知的效果';
    }

    if (duration) {
        description += `，持續 ${duration} 回合。`;
    }

    return description;
}

interface UseSkillPayload {
  userId: string;
  battleId: string;
  skillId: string;
  targetMonsterId?: string;
}

export interface UseSkillResult {
    success: boolean;
    error?: string;
    logMessage?: string;
    unlockedTitles?: string[];
}

export async function useSkill(payload: UseSkillPayload): Promise<UseSkillResult> {
  const { userId, battleId, skillId, targetMonsterId } = payload;
  if (!userId || !battleId || !skillId) {
    return { success: false, error: '缺少必要的使用技能資訊。', logMessage: '技能使用發生錯誤' };
  }

  const db = getAdminDb();
  const rtdb = getAdminRtdb();
  
  let updatedUserDataForCheck: User | null = null;

  try {
    const participantRtdbRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    
    const [userSnap, battleSnap, skillSnap] = await Promise.all([
        db.collection('users').doc(userId).get(),
        db.collection('combatEncounters').doc(battleId).get(),
        db.collection('skills').doc(skillId).get()
    ]);

    if (!userSnap.exists) throw new Error('找不到您的角色資料。');
    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');
    if (!skillSnap.exists) throw new Error('找不到指定的技能。');

    const user = userSnap.data() as User;
    const battle = battleSnap.data() as CombatEncounter;
    const skill = skillSnap.data() as Skill;
    
    const { data: gameData, error: gameDataError } = await getGameData({ factionId: user.factionId, raceId: user.raceId });
    if (gameDataError) throw new Error(gameDataError);
    const allItems = gameData?.items || [];
    const playerSkills = gameData?.skills || [];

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
    }

    const now = new Date();

    if (user.lastBattleActionTime) {
        const lastActionDate = user.lastBattleActionTime.toDate();
        const secondsSinceLastAction = (now.getTime() - lastActionDate.getTime()) / 1000;
        if (secondsSinceLastAction < BATTLE_COOLDOWN_SECONDS) {
            const remaining = Math.ceil(BATTLE_COOLDOWN_SECONDS - secondsSinceLastAction);
            throw new Error(`行動冷卻中... 請等待 ${remaining} 秒。`);
        }
    }
    if (battle.status !== 'active') throw new Error('戰場目前不是戰鬥狀態。');
    if (rtdbParticipant.currentHp <= 0) throw new Error('您的HP已歸零，無法使用技能。');
    if ((rtdbParticipant.cooldowns?.[skillId] ?? 0) > 0) throw new Error(`技能「${skill.name}」仍在冷卻中。`);

    const isFirstAction = !rtdbParticipant.isLocked;
    let finalSnapshotStats = rtdbParticipant.snapshotStats;
    
    if (isFirstAction) {
        const equippedItemIds = battle.participants?.[userId]?.equippedItems || [];
        const snapshotStats = await calculateStatsFromEquipment(user, equippedItemIds, allItems);
        
        finalSnapshotStats = snapshotStats;
        if (rtdbParticipant.currentHp === undefined) {
          rtdbParticipant.currentHp = snapshotStats.maxHp;
        }
    }
    
    if (!finalSnapshotStats) {
        throw new Error("找不到玩家屬性快照，首次行動邏輯可能出錯。");
    }
    
    let newHp = rtdbParticipant.currentHp;
    const newBuffs: ActiveBuff[] = [...(rtdbParticipant.buffs || [])];
    const newCooldowns: Record<string, number> = { ...(rtdbParticipant.cooldowns || {}) };
    
    const customName = user.customSkillNames?.[skillId];
    const finalSkillName = customName && customName.trim() !== '' ? customName : skill.name;
    let logMessages: string[] = [`${finalRoleName} 使用了「${finalSkillName}」。`];

    let totalDamageDealtThisAction = 0;
    
    let currentTotalAtk = finalSnapshotStats.atk;
    if (finalSnapshotStats.diceAtk && Array.isArray(finalSnapshotStats.diceAtk)) {
        finalSnapshotStats.diceAtk.forEach(dice => currentTotalAtk += rollDice(dice));
    }
    
    for (const effect of skill.effects) {
      const { effectType, value, probability, duration } = effect;

      switch (effectType) {
        case 'HEAL':
          newHp = Math.min(Number(newHp) + Number(value), Number(finalSnapshotStats.maxHp));
          logMessages.push(formatEffectLog(effect));
          break;
        case 'COST':
          newHp = Math.max(0, Number(newHp) - Number(value));
          logMessages.push(formatEffectLog(effect));
          break;
        case 'ATK_BUFF':
        case 'DEF_BUFF':
        case 'ATK_DEBUFF':
        case 'DEF_DEBUFF':
          if (duration && duration > 0) {
            const newBuff: ActiveBuff = { ...effect, turnsLeft: duration };
            newBuffs.push(newBuff);
            logMessages.push(formatEffectLog(effect));
          }
          break;
        case 'DIRECT_DMG': {
          if (!targetMonsterId) throw new Error('此技能需要指定一個目標。');
          const monsterRef = rtdb.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);
          let dmg = Number(value);
          if (dmg < 10) { dmg = Math.round(currentTotalAtk * dmg); }
          
          await monsterRef.transaction((currentHp) => (currentHp || 0) - dmg < 0 ? 0 : (currentHp || 0) - dmg);
          totalDamageDealtThisAction += dmg;
          logMessages.push(`對災獸造成 ${dmg} 點傷害。`);
          break;
        }
        case 'CHANCE_DMG': {
            if (!targetMonsterId) throw new Error('此技能需要指定一個目標。');
            const chance = probability || 50;
            const roll = Math.random() * 100;
            
            if (roll <= chance) {
                let dmg = Number(value);
                if (dmg < 10) { dmg = Math.round(currentTotalAtk * dmg); }

                const monsterRef = rtdb.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);
                await monsterRef.transaction((currentHp) => (currentHp || 0) - dmg < 0 ? 0 : (currentHp || 0) - dmg);
                totalDamageDealtThisAction += dmg;
                logMessages.push(`機率判定成功(${chance}%)！造成 ${dmg} 點傷害。`);
            } else {
                logMessages.push(`機率判定失敗(${chance}%)，未造成傷害。`);
            }
            break;
        }
      }
    }
    
    if (skill.cooldown > 0) {
        newCooldowns[skillId] = skill.cooldown;
    }
      
    const updates: Record<string, any> = {
      'currentHp': newHp,
      'buffs': newBuffs,
      'cooldowns': newCooldowns,
    };
    
    if (isFirstAction) {
      updates['isLocked'] = true;
      updates['snapshotStats'] = finalSnapshotStats;
    }

    await participantRtdbRef.update(updates);
    
    const currentSkillUsage = (user.stats?.skill_usage_count?.[skillId] || 0) + 1;
    const skillUserUpdate: {[key: string]: any} = {
      [`stats.skill_usage_count.${skillId}`]: currentSkillUsage,
      battleLock: battle.id,
      lastBattleActionTime: FieldValue.serverTimestamp(),
  };
  if (totalDamageDealtThisAction > 0) {
      skillUserUpdate['stats.combat_total_damage'] = FieldValue.increment(totalDamageDealtThisAction);
      skillUserUpdate['stats.combat_action_count'] = FieldValue.increment(1);
  }
  await db.collection('users').doc(userId).update(skillUserUpdate);
    
    const finalLogMessage = logMessages.join(' ');
    const logEntry: any = {
        encounterId: battleId, userId, 
        userFaction: finalFactionId,
        userOriginalFaction: originalFactionId,
        roleName: finalRoleName,
        logData: finalLogMessage,
        timestamp: new Date().toISOString(), turn: battle.turn, type: 'skill_used',
        damage: totalDamageDealtThisAction > 0 ? totalDamageDealtThisAction : null
    };
    await rtdb.ref(`battle_buffer/${battleId}`).push(logEntry);

    updatedUserDataForCheck = { ...user };
    if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
    if (!updatedUserDataForCheck.stats.skill_usage_count) updatedUserDataForCheck.stats.skill_usage_count = {};
    updatedUserDataForCheck.stats.skill_usage_count[skillId] = currentSkillUsage;
    if (totalDamageDealtThisAction > 0) {
        updatedUserDataForCheck.stats.combat_total_damage = (user.stats?.combat_total_damage || 0) + totalDamageDealtThisAction;
        updatedUserDataForCheck.stats.combat_action_count = (user.stats?.combat_action_count || 0) + 1;
    }
    
    const unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    
    return { success: true, logMessage: finalLogMessage, unlockedTitles };
  } catch (error: any) {
    console.error('Skill usage failed:', error);
    return { success: false, error: error.message || '使用技能時發生未知錯誤。', logMessage: '技能使用發生錯誤' };
  }
}
