
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, CombatEncounter, Skill, ActiveBuff, CombatEffect, RtdbParticipant } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { checkAndAwardAchievements } from './utils/achievement-checker';
import { initializeParticipantInRtdb, calculateStatsFromEquipment } from './utils/battle-utils';

const BATTLE_COOLDOWN_SECONDS = 20;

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
    return { success: false, error: '缺少必要的使用技能資訊。' };
  }

  const db = getAdminDb();
  const rtdb = getAdminRtdb();
  
  let updatedUserDataForCheck: User | null = null;

  try {
    const participantRtdbRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    
    // 1. Initialize & get RTDB state
    const rtdbParticipant = await initializeParticipantInRtdb(battleId, userId);
    
    // 2. Read other necessary docs
    const [userSnap, battleSnap, skillSnap] = await Promise.all([
        db.collection('users').doc(userId).get(),
        db.collection('combatEncounters').doc(battleId).get(),
        db.collection('skills').doc(skillId).get()
    ]);

    if (!userSnap.exists) throw new Error('找不到您的角色資料。');
    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');
    if (!skillSnap.exists) throw new Error('找不到指定的技能。');

    const user = userSnap.data() as User;
    
    const finalRoleName = rtdbParticipant.roleName || user.roleName || '未知玩家';
    const finalFactionId = rtdbParticipant.factionId || user.factionId || 'wanderer';

    if (!rtdbParticipant.roleName || !rtdbParticipant.factionId) {
        console.log(`[Auto-Fix] 修復玩家 ${userId} 的 RTDB 資料: ${finalRoleName} / ${finalFactionId}`);
        await participantRtdbRef.update({
            roleName: finalRoleName,
            factionId: finalFactionId
        });
        rtdbParticipant.roleName = finalRoleName;
        rtdbParticipant.factionId = finalFactionId;
    }

    const battle = battleSnap.data() as CombatEncounter;
    const skill = skillSnap.data() as Skill;
    const now = new Date();

    // 3. Pre-action checks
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
    
    // 4. First Action Logic & Stat Snapshot
    if (isFirstAction) {
        const equippedItemIds = battle.participants?.[userId]?.equippedItems || [];
        const snapshotStats = await calculateStatsFromEquipment(db, user, equippedItemIds);
        
        finalSnapshotStats = snapshotStats;
        if (rtdbParticipant.currentHp === undefined) {
          rtdbParticipant.currentHp = snapshotStats.maxHp;
        }
    }
    
    if (!finalSnapshotStats) {
        throw new Error("找不到玩家屬性快照，首次行動邏輯可能出錯。");
    }
    
    // 5. Skill Effect Logic: Always start from the true current HP from RTDB
    let newHp = rtdbParticipant.currentHp;
    const newBuffs: ActiveBuff[] = [...(rtdbParticipant.buffs || [])];
    const newCooldowns: Record<string, number> = { ...(rtdbParticipant.cooldowns || {}) };
    let logMessages: string[] = [`${finalRoleName} 使用了「${skill.name}」。`];
    let totalDamageDealtThisAction = 0;
    const rtdbMonsterHpUpdates: { [monsterId: string]: number } = {};
    
    for (const effect of skill.effects) {
      const { effectType, value, probability, duration } = effect;

      switch (effectType) {
        case 'HEAL':
          const currentVal = Number(newHp);
          const healVal = Number(value);
          const maxVal = Number(finalSnapshotStats.maxHp);
          newHp = Math.min(currentVal + healVal, maxVal);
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
        case 'DIRECT_DMG':
        case 'CHANCE_DMG':
          if (!targetMonsterId) throw new Error('此技能需要指定一個目標。');
          const targetIndex = battle.monsters.findIndex(m => m.monsterId === targetMonsterId);
          if (targetIndex === -1) throw new Error('找不到指定的目標。');
          
          let targetMonster = battle.monsters[targetIndex];
          const monsterHpSnap = await rtdb.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`).get();
          const currentMonsterHp = monsterHpSnap.exists() ? monsterHpSnap.val() : targetMonster.hp;
          if (currentMonsterHp <= 0) throw new Error('目標已經被擊敗了。');

          let damageDealt = 0;
          if (effectType === 'DIRECT_DMG') {
            damageDealt = Number(value);
          } else if (effectType === 'CHANCE_DMG') {
            const roll = Math.random() * 100;
            if (roll <= (probability || 100)) {
              damageDealt = Number(value);
            }
          }

          if (damageDealt > 0) {
            totalDamageDealtThisAction += damageDealt;
            const updatedMonsterHp = Math.max(0, currentMonsterHp - damageDealt);
            rtdbMonsterHpUpdates[targetMonsterId] = updatedMonsterHp;
            logMessages.push(`對 ${targetMonster.name} 造成了 ${damageDealt} 點傷害。`);
          } else {
            logMessages.push(`的「${skill.name}」未對 ${targetMonster.name} 造成傷害。`);
          }
          break;
      }
    }
    
    // 6. Update Cooldowns
    if (skill.cooldown > 0) {
        newCooldowns[skillId] = skill.cooldown;
    }
      
    // 7. Prepare & Execute Updates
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

    for (const monsterId in rtdbMonsterHpUpdates) {
        await rtdb.ref(`battle_state/${battleId}/monsters/${monsterId}`).set(rtdbMonsterHpUpdates[monsterId]);
    }
    
    const currentSkillUsage = (user.stats?.skill_usage_count?.[skillId] || 0) + 1;
    await db.collection('users').doc(userId).update({
        [`stats.skill_usage_count.${skillId}`]: currentSkillUsage,
        lastBattleActionTime: FieldValue.serverTimestamp(),
        battleLock: battle.id
    });
    
    // Log entry
    const finalLogMessage = logMessages.join(' ');
    const logEntry: any = {
        encounterId: battleId, userId, 
        userFaction: finalFactionId,
        roleName: finalRoleName,
        logData: finalLogMessage,
        timestamp: new Date().toISOString(), turn: battle.turn, type: 'skill_used',
    };
    if (totalDamageDealtThisAction > 0) logEntry.damage = totalDamageDealtThisAction;
    await rtdb.ref(`battle_buffer/${battleId}`).push(logEntry);

    // Achievement Check
    updatedUserDataForCheck = { ...user };
    if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
    if (!updatedUserDataForCheck.stats.skill_usage_count) updatedUserDataForCheck.stats.skill_usage_count = {};
    updatedUserDataForCheck.stats.skill_usage_count[skillId] = currentSkillUsage;
    
    const unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    
    return { success: true, logMessage: finalLogMessage, unlockedTitles };
  } catch (error: any) {
    console.error('Skill usage failed:', error);
    return { success: false, error: error.message || '使用技能失敗，請稍後再試。' };
  }
}
