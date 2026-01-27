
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
      const hpBeforeAttack = playerParticipantData.hp;

      // --- REVISED DAMAGE CALCULATION ---

      // 1. Get equipped item data
      const currentEquippedItemIds = playerParticipantData.equippedItems || [];
      const itemRefs = currentEquippedItemIds.map(id => db.collection('items').doc(id));
      const itemDocs = await Promise.all(itemRefs.map(ref => transaction.get(ref)));
      const equippedItems = itemDocs.map(doc => doc.data() as Item).filter(Boolean);

      // 2. Initialize outgoing damage components
      const baseAtk = user.attributes.atk;
      let flatAtkBonus = 0;
      let atkMultiplier = 1.0;
      const diceAtkStrings: string[] = [];

      // 3. Process equipment effects for outgoing damage
      equippedItems.forEach(item => {
        item.effects?.forEach(effect => {
          if ('attribute' in effect && effect.attribute === 'atk') {
            const attrEffect = effect as AttributeEffect;
            if (attrEffect.operator === '+') {
              flatAtkBonus += Number(attrEffect.value);
            } else if (attrEffect.operator === '*') {
              atkMultiplier *= Number(attrEffect.value);
            } else if (attrEffect.operator === 'd') {
              diceAtkStrings.push(String(attrEffect.value));
            }
          }
        });
      });

      // 4. Process active buffs/debuffs from skills
      (playerParticipantData.activeBuffs || []).forEach(buff => {
        if (buff.effectType === 'ATK_BUFF') atkMultiplier += Number(buff.value);
        if (buff.effectType === 'ATK_DEBUFF') atkMultiplier -= Number(buff.value);
      });
      
      // 5. Calculate total dice damage
      const totalDiceDamage = diceAtkStrings.reduce((sum, diceString) => sum + parseDice(diceString), 0);

      // 6. Calculate final player damage based on new formula: (Base + Flat + Dice) * Multiplier
      const finalPlayerDamage = Math.round((baseAtk + flatAtkBonus + totalDiceDamage) * Math.max(0, atkMultiplier));
      const newMonsterHP = Math.max(0, targetMonster.hp - finalPlayerDamage);
      targetMonster.hp = newMonsterHP;

      // --- REVISED INCOMING DAMAGE CALCULATION ---

      // 1. Initialize incoming damage components
      const baseDef = user.attributes.def;
      let flatDefBonus = 0;
      const diceDefStrings: string[] = [];
      
      // 2. Process equipment for defense
      equippedItems.forEach(item => {
        item.effects?.forEach(effect => {
          if ('attribute' in effect && effect.attribute === 'def') {
            const attrEffect = effect as AttributeEffect;
            if (attrEffect.operator === '+') flatDefBonus += Number(attrEffect.value);
            if (attrEffect.operator === 'd') diceDefStrings.push(String(attrEffect.value));
          }
        });
      });
      
      // 3. Calculate final player defense
      const totalDiceDef = diceDefStrings.reduce((sum, diceString) => sum + parseDice(diceString), 0);
      const finalPlayerDef = baseDef + flatDefBonus + totalDiceDef;
      
      // 4. Process buffs/debuffs for incoming damage
      let incomingDamageMultiplier = 1.0;
      (playerParticipantData.activeBuffs || []).forEach(buff => {
        if (buff.effectType === 'DEF_BUFF') incomingDamageMultiplier -= Number(buff.value);
        if (buff.effectType === 'DEF_DEBUFF') incomingDamageMultiplier += Number(buff.value);
      });

      // 5. Calculate final damage taken
      const monsterRawDamage = parseMonsterAtk(targetMonster.atk);
      const finalMonsterDamage = Math.round(Math.max(0, monsterRawDamage - finalPlayerDef) * Math.max(0, incomingDamageMultiplier));
      playerParticipantData.hp = Math.max(0, playerParticipantData.hp - finalMonsterDamage);
      
      // --- END REVISED CALCULATIONS ---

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
      
      if (hpBeforeAttack > 0 && playerParticipantData.hp <= 0) { 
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
