
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, CombatEncounter, Skill, ActiveBuff, CombatLog, Monster } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';

const BATTLE_COOLDOWN_SECONDS = 20;

// Helper function to roll dice, needed for probabilistic damage
function rollDice(diceNotation: string): number {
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

// Helper function to parse a value that could be a number or a dice string
function parseSkillValue(value: string | number | undefined): number {
  if (value === undefined) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (value.toLowerCase().includes('d')) {
      return rollDice(value);
    }
    return Number(value) || 0;
  }
  return 0;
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

  try {
    const { logMessage, logEntry, rtdbHpUpdates } = await db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);
      const battleDoc = await transaction.get(battleRef);
      const skillDoc = await transaction.get(skillRef);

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
      if (!participantData) {
        // Initialize participant if they aren't in the battle yet
        participantData = {
          hp: user.attributes.hp,
          roleName: user.roleName,
          factionId: user.factionId,
          equippedItems: [],
          activeBuffs: [],
          skillCooldowns: {},
        };
      }

      if (participantData.hp <= 0) throw new Error('您的HP已歸零，無法使用技能。');
      if (participantData.skillCooldowns?.[skillId] > 0) throw new Error(`技能「${skill.name}」仍在冷卻中。`);

      // Initialize fields if they don't exist
      const activeBuffs = participantData.activeBuffs || [];
      const skillCooldowns = participantData.skillCooldowns || {};
      const monsters = [...battle.monsters];
      let logMessages: string[] = [];
      let totalDamageDealtThisAction = 0;
      const rtdbHpUpdates: { [monsterId: string]: number } = {};


      // Apply skill effects
      for (const effect of skill.effects) {
          // --- Effects that apply buffs/debuffs or self-damage ---
          if (effect.duration || effect.effectType === 'hp_cost' || effect.effectType === 'hp_recovery') {
              if (effect.duration) {
                  const newBuff: ActiveBuff = { ...effect, turnsLeft: effect.duration };
                  activeBuffs.push(newBuff);
                  logMessages.push(`${user.roleName} 獲得了「${skill.name}」的增益效果。`);
              }
              if (effect.effectType === 'hp_cost') {
                  const cost = parseSkillValue(effect.value);
                  participantData.hp = Math.max(0, participantData.hp - cost);
                   logMessages.push(`${user.roleName} 消耗了 ${cost} HP 來發動「${skill.name}」。`);
              }
              if (effect.effectType === 'hp_recovery') {
                  const recovery = parseSkillValue(effect.value);
                  const maxHP = user.attributes.hp;
                  participantData.hp = Math.min(maxHP, participantData.hp + recovery);
                  logMessages.push(`${user.roleName} 恢復了 ${recovery} HP。`);
              }
          }
          // --- Effects that target a monster ---
          else if (effect.effectType === 'direct_damage' || effect.effectType === 'probabilistic_damage') {
              if (!targetMonsterId) throw new Error('此技能需要指定一個目標。');
              const targetIndex = monsters.findIndex(m => m.monsterId === targetMonsterId);
              if (targetIndex === -1) throw new Error('找不到指定的目標。');
              
              let targetMonster = monsters[targetIndex];
              if (targetMonster.hp <= 0) throw new Error('目標已經被擊敗了。');

              let damageDealt = 0;
              if (effect.effectType === 'direct_damage') {
                   damageDealt = parseSkillValue(effect.value);
              } 
              else if (effect.effectType === 'probabilistic_damage') {
                  const roll = Math.random() * 100;
                  if (roll <= (parseSkillValue(effect.probability))) {
                      damageDealt = parseSkillValue(effect.value);
                  }
              }

              if (damageDealt > 0) {
                 totalDamageDealtThisAction += damageDealt;
                 const newHp = Math.max(0, targetMonster.hp - damageDealt);
                 targetMonster.hp = newHp;
                 monsters[targetIndex] = targetMonster;
                 rtdbHpUpdates[targetMonsterId] = newHp;
                 logMessages.push(`${user.roleName} 使用「${skill.name}」對 ${targetMonster.name} 造成了 ${damageDealt} 點直接傷害。`);
              } else {
                 logMessages.push(`${user.roleName} 的「${skill.name}」未對 ${targetMonster.name} 造成傷害。`);
              }
          }
      }
      
      // Set skill cooldown
      if (skill.cooldown > 0) {
          skillCooldowns[skillId] = skill.cooldown;
      }

      // Update participant and battle data
      transaction.update(battleRef, {
        monsters,
        [`participants.${userId}`]: {
          ...participantData,
          activeBuffs: activeBuffs,
          skillCooldowns: skillCooldowns,
        },
      });

      // Update user's last action timestamp
      transaction.update(userRef, { lastBattleActionTime: FieldValue.serverTimestamp() });

      // Log the action
      const finalLogMessage = logMessages.length > 0 ? logMessages.join(' ') : `${user.roleName} 使用了「${skill.name}」。`;
      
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

    // --- Update RTDB HP (outside transaction) ---
    if (Object.keys(rtdbHpUpdates).length > 0) {
        for (const monsterId in rtdbHpUpdates) {
            await rtdbAdmin.ref(`battle_state/${battleId}/monsters/${monsterId}`).set(rtdbHpUpdates[monsterId]);
        }
    }

    // --- Write to Realtime Database Log Buffer (outside transaction) ---
    if (logEntry) {
        const battleLogRtdbRef = rtdbAdmin.ref(`battle_buffer/${battleId}`);
        const rtdbLogEntry = { ...logEntry, timestamp: new Date().toISOString() };
        await battleLogRtdbRef.push(rtdbLogEntry);
    }

    return { success: true, logMessage };
  } catch (error: any) {
    console.error('Skill usage failed:', error);
    return { success: false, error: error.message || '使用技能失敗，請稍後再試。' };
  }
}
