
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, CombatEncounter, Skill, ActiveBuff, CombatEffect, Item, AttributeEffect, Participant } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { checkAndAwardAchievements } from './utils/achievement-checker';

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
        // Damage types are handled separately as they need a target name.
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
  targetMonsterId?: string; // Optional for targeted skills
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
  const rtdbAdmin = getAdminRtdb();
  const userRef = db.collection('users').doc(userId);
  const battleRef = db.collection('combatEncounters').doc(battleId);
  const skillRef = db.collection('skills').doc(skillId);
  
  let updatedUserDataForCheck: User | null = null;

  try {
    const { logMessage, logEntry, rtdbHpUpdates } = await db.runTransaction(async (transaction) => {
      const [userDoc, battleDoc, skillDoc] = await Promise.all([
          transaction.get(userRef),
          transaction.get(battleRef),
          transaction.get(skillRef)
      ]);

      if (!userDoc.exists) throw new Error('找不到您的角色資料。');
      if (!battleDoc.exists) throw new Error('找不到指定的戰場。');
      if (!skillDoc.exists) throw new Error('找不到指定的技能。');

      const user = userDoc.data() as User;
      const battle = battleDoc.data() as CombatEncounter;
      const skill = skillDoc.data() as Skill;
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
      
      let participantData = battle.participants?.[userId];
      
      // --- PHASE 3: LOCKING & SNAPSHOTTING LOGIC START ---
      let isFirstAction = false;
      let snapshotStats = participantData?.snapshotStats;

      if (!participantData || !participantData.isEquipmentLocked) {
          isFirstAction = true;
          
          let maxHP = user.attributes.hp;
          let baseAtk = user.attributes.atk;
          let baseDef = user.attributes.def;

          // Fetch items for accurate snapshot calculation
          const equippedItemIds = participantData?.equippedItems || [];
          if (equippedItemIds.length > 0) {
              const itemRefs = equippedItemIds.map(id => db.collection('items').doc(id));
              const itemDocs = await Promise.all(itemRefs.map(ref => transaction.get(ref)));
              
              itemDocs.forEach(doc => {
                  if (doc.exists) {
                      const item = doc.data() as Item;
                      item.effects?.forEach(eff => {
                          const effect = eff as AttributeEffect;
                          if (effect.attribute === 'hp' && effect.operator === '+') maxHP += Number(effect.value);
                      });
                  }
              });
          }
          
          snapshotStats = {
              maxHp: maxHP,
              atk: baseAtk,
              def: baseDef
          };
      }

      if (!participantData) {
        participantData = {
          hp: snapshotStats!.maxHp,
          roleName: user.roleName,
          factionId: user.factionId,
          equippedItems: [],
          activeBuffs: [],
          skillCooldowns: {},
          isEquipmentLocked: true,
          snapshotStats: snapshotStats,
        };
      } else if (isFirstAction) {
           participantData.isEquipmentLocked = true;
           participantData.snapshotStats = snapshotStats;
      }

      const effectiveMaxHp = participantData.snapshotStats?.maxHp || user.attributes.hp;
      // --- PHASE 3 END ---

      if (participantData.hp <= 0) throw new Error('您的HP已歸零，無法使用技能。');
      if (participantData.skillCooldowns?.[skillId] > 0) throw new Error(`技能「${skill.name}」仍在冷卻中。`);

      const activeBuffs = participantData.activeBuffs || [];
      const skillCooldowns = participantData.skillCooldowns || {};
      const monsters = [...battle.monsters];
      let logMessages: string[] = [`${user.roleName} 使用了「${skill.name}」。`];
      let totalDamageDealtThisAction = 0;
      const rtdbHpUpdates: { [monsterId: string]: number } = {};


      for (const effect of skill.effects) {
        const { effectType, value, probability, duration } = effect;

        switch (effectType) {
          case 'HEAL':
            // Use effectiveMaxHp (from snapshot) as the limit
            participantData.hp = Math.min(effectiveMaxHp, participantData.hp + value);
            logMessages.push(formatEffectLog(effect));
            break;
          case 'COST':
            participantData.hp = Math.max(0, participantData.hp - value);
            logMessages.push(formatEffectLog(effect));
            break;
          case 'ATK_BUFF':
          case 'DEF_BUFF':
          case 'ATK_DEBUFF':
          case 'DEF_DEBUFF':
            if (duration && duration > 0) {
              const newBuff: ActiveBuff = { ...effect, turnsLeft: duration };
              activeBuffs.push(newBuff);
              logMessages.push(formatEffectLog(effect));
            }
            break;
          case 'DIRECT_DMG':
          case 'CHANCE_DMG':
            if (!targetMonsterId) throw new Error('此技能需要指定一個目標。');
            const targetIndex = monsters.findIndex(m => m.monsterId === targetMonsterId);
            if (targetIndex === -1) throw new Error('找不到指定的目標。');
            
            let targetMonster = monsters[targetIndex];
            if (targetMonster.hp <= 0) throw new Error('目標已經被擊敗了。');

            let damageDealt = 0;
            if (effectType === 'DIRECT_DMG') {
              damageDealt = value;
            } else if (effectType === 'CHANCE_DMG') {
              const roll = Math.random() * 100;
              if (roll <= (probability || 100)) {
                damageDealt = value;
              }
            }

            if (damageDealt > 0) {
              totalDamageDealtThisAction += damageDealt;
              const newHp = Math.max(0, targetMonster.hp - damageDealt);
              targetMonster.hp = newHp;
              monsters[targetIndex] = targetMonster;
              rtdbHpUpdates[targetMonsterId] = newHp;
              logMessages.push(`對 ${targetMonster.name} 造成了 ${damageDealt} 點傷害。`);
            } else {
              logMessages.push(`的「${skill.name}」未對 ${targetMonster.name} 造成傷害。`);
            }
            break;
        }
      }
      
      if (skill.cooldown > 0) {
          skillCooldowns[skillId] = skill.cooldown;
      }
      
      const currentSkillUsage = (user.stats?.skill_usage_count?.[skillId] || 0) + 1;

      const userUpdateData: { [key: string]: any } = { 
          [`stats.skill_usage_count.${skillId}`]: currentSkillUsage,
          lastBattleActionTime: FieldValue.serverTimestamp() 
      };
      
      if (!user.battleLock) {
        userUpdateData.battleLock = battleId;
      }
      transaction.update(userRef, userUpdateData);

      updatedUserDataForCheck = { ...user };
      if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
      if (!updatedUserDataForCheck.stats.skill_usage_count) updatedUserDataForCheck.stats.skill_usage_count = {};
      updatedUserDataForCheck.stats.skill_usage_count[skillId] = currentSkillUsage;


      transaction.update(battleRef, {
        monsters,
        [`participants.${userId}`]: {
          ...participantData,
          hp: participantData.hp, // Ensure HP is updated
          activeBuffs: activeBuffs,
          skillCooldowns: skillCooldowns,
          isEquipmentLocked: true, // Ensure Lock is saved
          snapshotStats: participantData.snapshotStats // Ensure Snapshot is saved
        },
      });

      const finalLogMessage = logMessages.join(' ');
      
      const logEntry: any = {
        encounterId: battleId,
        userId: userId,
        userFaction: user.factionId,
        logData: finalLogMessage,
        timestamp: FieldValue.serverTimestamp(),
        turn: battle.turn,
        type: 'skill_used',
      };

      if (totalDamageDealtThisAction > 0) {
          logEntry.damage = totalDamageDealtThisAction;
      }
      
      return { logMessage: finalLogMessage, logEntry, rtdbHpUpdates };
    });

    if (Object.keys(rtdbHpUpdates).length > 0) {
        for (const monsterId in rtdbHpUpdates) {
            await rtdbAdmin.ref(`battle_state/${battleId}/monsters/${monsterId}`).set(rtdbHpUpdates[monsterId]);
        }
    }

    if (logEntry) {
        const battleLogRtdbRef = rtdbAdmin.ref(`battle_buffer/${battleId}`);
        const rtdbLogEntry = { ...logEntry, timestamp: new Date().toISOString() };
        await battleLogRtdbRef.push(rtdbLogEntry);
    }

    let unlockedTitles: string[] = [];
    if (updatedUserDataForCheck) {
        unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }
    
    return { success: true, logMessage, unlockedTitles };
  } catch (error: any) {
    console.error('Skill usage failed:', error);
    return { success: false, error: error.message || '使用技能失敗，請稍後再試。' };
  }
}
