'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, Monster, ActiveBuff, Participant, AttributeEffect } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';

interface PerformAttackPayload {
  userId: string;
  battleId: string;
  targetMonsterId: string;
  equippedItemIds: string[];
  supportedFaction: 'yelu' | 'association' | null;
}

export interface PerformAttackResult {
    success: boolean;
    error?: string;
    logMessage?: string;
    monsterDamage?: number;
    playerDamage?: number;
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
  const { userId, battleId, targetMonsterId, equippedItemIds, supportedFaction } = payload;
  if (!userId || !battleId || !targetMonsterId) {
    return { success: false, error: '缺少必要的戰鬥資訊。' };
  }

  const db = getAdminDb();
  const rtdbAdmin = getAdminRtdb();
  const userRef = db.collection('users').doc(userId);
  const battleRef = db.collection('combatEncounters').doc(battleId);
  const rtdbMonsterRef = rtdbAdmin.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);

  try {
    const { logMessage, playerDamage, monsterDamage, logEntry, newMonsterHP } = await db.runTransaction(async (transaction) => {
      const [userDoc, battleDoc] = await Promise.all([
        transaction.get(userRef),
        transaction.get(battleRef)
      ]);

      if (!userDoc.exists) throw new Error('找不到您的角色資料。');
      if (!battleDoc.exists) throw new Error('找不到指定的戰場。');

      const user = userDoc.data() as User;
      const battle = battleDoc.data() as CombatEncounter;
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
      
      const targetMonsterIndex = battle.monsters.findIndex(m => m.monsterId === targetMonsterId);
      if (targetMonsterIndex === -1) throw new Error('找不到指定的目標。');
      
      const targetMonster = { ...battle.monsters[targetMonsterIndex] };
      if (targetMonster.hp <= 0) throw new Error('目標已經被擊敗了。');

      let playerParticipantData = battle.participants?.[userId];
      if (!playerParticipantData) {
        playerParticipantData = {
          hp: user.attributes.hp,
          roleName: user.roleName,
          factionId: user.factionId,
          equippedItems: equippedItemIds,
          activeBuffs: [],
          skillCooldowns: {},
        };
      } else {
        playerParticipantData.activeBuffs = playerParticipantData.activeBuffs || [];
        playerParticipantData.skillCooldowns = playerParticipantData.skillCooldowns || {};
      }

      if (playerParticipantData.hp <= 0) throw new Error('您的HP已歸零，無法行動。');

      // --- 1. Calculate Player Damage ---
      const baseAtk = user.attributes.atk;
      let atkMultiplier = 1.0;
      let extraFlatDamage = 0;

      // --- 2. Calculate Incoming Damage ---
      const baseDef = user.attributes.def;
      let defMultiplier = 1.0; 

      // Apply buffs/debuffs from skills and items
      const allEffects: ActiveBuff[] = playerParticipantData.activeBuffs || [];
      
      allEffects.forEach(effect => {
        switch(effect.effectType) {
          case 'ATK_BUFF': atkMultiplier += effect.value; break;
          case 'ATK_DEBUFF': atkMultiplier -= effect.value; break;
          case 'DEF_BUFF': defMultiplier -= effect.value; break;
          case 'DEF_DEBUFF': defMultiplier += effect.value; break;
          case 'DIRECT_DMG': extraFlatDamage += effect.value; break;
        }
      });
      
      const finalPlayerAtk = baseAtk * Math.max(0, atkMultiplier) + extraFlatDamage;
      const finalPlayerDamage = Math.round(finalPlayerAtk);

      const newMonsterHP = Math.max(0, targetMonster.hp - finalPlayerDamage);
      targetMonster.hp = newMonsterHP;
      
      const monsterRawDamage = parseMonsterAtk(targetMonster.atk);
      const finalMonsterDamage = Math.round(monsterRawDamage * Math.max(0, defMultiplier));
      
      playerParticipantData.hp = Math.max(0, playerParticipantData.hp - finalMonsterDamage);

      const updatedBuffs = (playerParticipantData.activeBuffs || [])
        .map(buff => ({ ...buff, turnsLeft: buff.turnsLeft - 1 }))
        .filter(buff => buff.turnsLeft > 0);
        
      const updatedCooldowns = { ...playerParticipantData.skillCooldowns };
      for (const skillId in updatedCooldowns) {
        updatedCooldowns[skillId] = Math.max(0, updatedCooldowns[skillId] - 1);
      }

      const userUpdateData: { [key: string]: any } = {
        'statistics.combat_total_damage': FieldValue.increment(finalPlayerDamage),
        'statistics.combat_action_count': FieldValue.increment(1),
        'lastBattleActionTime': FieldValue.serverTimestamp()
      };

      if (!user.battleLock) {
        userUpdateData.battleLock = battleId;
      }
      
      if (user.lastParticipatedBattleId !== battleId) {
        userUpdateData['statistics.combat_participation_count'] = FieldValue.increment(1);
        userUpdateData.lastParticipatedBattleId = battleId;
      }
      
      if (playerParticipantData.hp <= 0 && user.hp > 0) { 
        userUpdateData['statistics.combat_death_count'] = FieldValue.increment(1);
      }

      transaction.update(userRef, userUpdateData);

      const updatedMonsters = [...battle.monsters];
      updatedMonsters[targetMonsterIndex] = targetMonster;
      
      const updatedParticipantData: Participant = {
        ...playerParticipantData,
        hp: playerParticipantData.hp,
        equippedItems: equippedItemIds,
        activeBuffs: updatedBuffs,
        skillCooldowns: updatedCooldowns,
      };

      if (user.factionId === 'wanderer' && supportedFaction) {
        updatedParticipantData.supportedFaction = supportedFaction;
      }
      
      transaction.update(battleRef, { 
          monsters: updatedMonsters,
          participants: { ...battle.participants, [userId]: updatedParticipantData },
      });
      
      const logMessage = `${user.roleName} 對 ${targetMonster.name} 造成 ${finalPlayerDamage} 點傷害，並受到 ${finalMonsterDamage} 點反擊傷害。`;
      
      const logEntry = {
           encounterId: battleId,
           userId: userId,
           userFaction: user.factionId,
           logData: logMessage,
           timestamp: FieldValue.serverTimestamp(),
           turn: battle.turn, 
           type: 'player_attack',
           damage: finalPlayerDamage,
      };

      return { logMessage, playerDamage: finalMonsterDamage, monsterDamage: finalPlayerDamage, logEntry, newMonsterHP };
    });
    
    await rtdbMonsterRef.set(newMonsterHP);

    if (logEntry) {
        const battleLogRtdbRef = rtdbAdmin.ref(`battle_buffer/${battleId}`);
        const rtdbLogEntry = { ...logEntry, timestamp: new Date().toISOString() };
        await battleLogRtdbRef.push(rtdbLogEntry);
    }
    
    return { success: true, logMessage, playerDamage, monsterDamage };
  } catch (error: any)
{
    console.error('Attack failed:', error);
    return { success: false, error: error.message || '攻擊失敗，請稍後再試。' };
  }
}
