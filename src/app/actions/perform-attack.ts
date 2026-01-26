
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, Monster, AttributeEffect, ActiveBuff, Participant } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { checkAndAwardAchievements } from './utils/achievement-checker';

interface PerformAttackPayload {
  userId: string;
  battleId: string;
  targetMonsterId: string;
  equippedItemIds: string[];
  supportedFaction: 'yelu' | 'association' | null;
  usedConsumableItemId?: string;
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


function parseAtk(atkString: string | undefined): number {
  if(!atkString) return 0;
  
  const parts = atkString.split('+');
  let totalAtk = parseInt(parts[0], 10) || 0;

  if (parts[1]) {
    totalAtk += rollDice(parts[1]);
  }
  return totalAtk;
}


export async function performAttack(payload: PerformAttackPayload): Promise<PerformAttackResult> {
  const { userId, battleId, targetMonsterId, equippedItemIds, supportedFaction, usedConsumableItemId } = payload;
  if (!userId || !battleId || !targetMonsterId) {
    return { success: false, error: '缺少必要的戰鬥資訊。' };
  }

  const db = getAdminDb();
  const rtdbAdmin = getAdminRtdb();
  const userRef = db.collection('users').doc(userId);
  const battleRef = db.collection('combatEncounters').doc(battleId);
  const rtdbMonsterRef = rtdbAdmin.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);
  
  let updatedUserDataForCheck: User | null = null;
  let finalPlayerDamageForCheck = 0;

  try {
    const { logMessage, playerDamage, monsterDamage, logEntry, newMonsterHP, user, finalPlayerDamage } = await db.runTransaction(async (transaction) => {
      const userDoc = await transaction.get(userRef);
      const battleDoc = await transaction.get(battleRef);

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

      // --- [新增] 讀取消耗品資料 ---
      let consumableItem: Item | null = null;
      if (usedConsumableItemId) {
          const consumableDoc = await transaction.get(db.collection('items').doc(usedConsumableItemId));
          if (consumableDoc.exists) {
              consumableItem = consumableDoc.data() as Item;
          }
      }
      
      if (battle.status !== 'active') throw new Error('戰場目前不是戰鬥狀態。');
      
      const targetMonsterIndex = battle.monsters.findIndex(m => m.monsterId === targetMonsterId);
      if (targetMonsterIndex === -1) throw new Error('找不到指定的目標。');
      
      const targetMonster = { ...battle.monsters[targetMonsterIndex] };
      if (targetMonster.hp <= 0) throw new Error('目標已經被擊敗了。');

      // --- Get or initialize player's participant data ---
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
        // Ensure all optional fields exist
        playerParticipantData.activeBuffs = playerParticipantData.activeBuffs || [];
        playerParticipantData.skillCooldowns = playerParticipantData.skillCooldowns || {};
      }


      if (playerParticipantData.hp <= 0) throw new Error('您的HP已歸零，無法行動。');

      // --- 1. Calculate Player Damage ---
      let playerBaseAtk = user.attributes.atk;
      let playerAtkMultiplier = 1;
      let playerDiceDamage = 0;
      let playerBaseDef = user.attributes.def;
      let playerDefMultiplier = 1;

      const processItemEffects = (item: Item) => {
        item.effects?.forEach(effect => {
            if ('attribute' in effect) {
                 const attrEffect = effect as AttributeEffect;
                 if (attrEffect.attribute === 'atk') {
                    if (attrEffect.operator === '+') playerBaseAtk += Number(attrEffect.value);
                    else if (attrEffect.operator === '*') playerAtkMultiplier *= Number(attrEffect.value);
                    else if (attrEffect.operator === 'd') playerDiceDamage += rollDice(String(attrEffect.value));
                 }
                 if(effect.attribute === 'def') {
                     if(attrEffect.operator === '+') playerBaseDef += Number(attrEffect.value);
                     else if (attrEffect.operator === '*') playerDefMultiplier *= Number(attrEffect.value);
                 }
            }
        });
      };
      
      // Apply equipped item effects
      let itemDocs: FirebaseFirestore.DocumentSnapshot[] = [];
      if (equippedItemIds.length > 0) {
        const itemRefs = equippedItemIds.map(id => db.collection('items').doc(id));
        itemDocs = await transaction.getAll(...itemRefs);
        itemDocs.forEach(itemDoc => {
            if(itemDoc.exists) {
                processItemEffects(itemDoc.data() as Item);
            }
        });
      }

      // Apply consumable item effects
      if (consumableItem) {
          processItemEffects(consumableItem);
      }
      
      // Apply active skill buffs
      const activeBuffs = playerParticipantData.activeBuffs || [];
      activeBuffs.forEach(buff => {
        if (buff.effectType === 'atk_buff') {
          playerAtkMultiplier *= (Number(buff.value) || 1);
        }
        if (buff.effectType === 'def_buff') {
          playerDefMultiplier *= (Number(buff.value) || 1);
        }
      });
      
      const finalPlayerAtk = Math.round(playerBaseAtk * playerAtkMultiplier);
      const finalPlayerDamage = finalPlayerAtk + playerDiceDamage;
      const newMonsterHP = Math.max(0, targetMonster.hp - finalPlayerDamage);
      targetMonster.hp = newMonsterHP;
      
      const finalPlayerDef = Math.round(playerBaseDef * playerDefMultiplier);

      // --- 2. Calculate Monster Damage ---
      const monsterRawDamage = parseAtk(targetMonster.atk);
      const finalMonsterDamage = Math.max(0, monsterRawDamage - finalPlayerDef);
      playerParticipantData.hp = Math.max(0, playerParticipantData.hp - finalMonsterDamage);

      // --- 3. Update buffs and cooldowns ---
      const updatedBuffs = (playerParticipantData.activeBuffs || [])
        .map(buff => ({ ...buff, turnsLeft: buff.turnsLeft - 1 }))
        .filter(buff => buff.turnsLeft > 0);
        
      const updatedCooldowns = { ...playerParticipantData.skillCooldowns };
      for (const skillId in updatedCooldowns) {
        updatedCooldowns[skillId] = Math.max(0, updatedCooldowns[skillId] - 1);
      }

      // --- 4. Prepare User Statistics Update ---
      const userUpdateData: { [key: string]: any } = {
        'statistics.combat_total_damage': FieldValue.increment(finalPlayerDamage),
        'statistics.combat_action_count': FieldValue.increment(1),
        'lastBattleActionTime': FieldValue.serverTimestamp()
      };
      
      // Zero Damage Trigger Logic
      if (finalPlayerDamage === 0) {
        // 1. 檢查裝備
        itemDocs.forEach(itemDoc => {
          if (itemDoc.exists) {
            const item = itemDoc.data() as Item;
            if (item.secretTrigger?.type === 'zero_damage') {
              const trigger = item.secretTrigger;
              const counterKey = trigger.counterKey || `zero_damage_${item.id}`;
              userUpdateData[`hiddenCounters.${counterKey}`] = FieldValue.increment(1);

              if (trigger.awardTitleId && trigger.threshold) {
                const currentCount = user.hiddenCounters?.[counterKey] || 0;
                if ((currentCount + 1) >= trigger.threshold && !user.titles.includes(trigger.awardTitleId)) {
                  userUpdateData.titles = FieldValue.arrayUnion(trigger.awardTitleId);
                }
              }
            }
          }
        });

        // 2. 檢查消耗品
        if (consumableItem && consumableItem.secretTrigger?.type === 'zero_damage') {
            const trigger = consumableItem.secretTrigger;
            const counterKey = trigger.counterKey || `zero_damage_${consumableItem.id}`;
            userUpdateData[`hiddenCounters.${counterKey}`] = FieldValue.increment(1);
    
            if (trigger.awardTitleId && trigger.threshold) {
                const currentCount = user.hiddenCounters?.[counterKey] || 0;
                if ((currentCount + 1) >= trigger.threshold && !user.titles.includes(trigger.awardTitleId)) {
                    userUpdateData.titles = FieldValue.arrayUnion(trigger.awardTitleId);
                }
            }
        }
      }

      // Consume item if used
      if (consumableItem && usedConsumableItemId) {
          const userItems = [...(user.items || [])];
          const itemIndex = userItems.indexOf(usedConsumableItemId);
          if (itemIndex > -1) {
              userItems.splice(itemIndex, 1);
              userUpdateData.items = userItems;
              userUpdateData[`itemUseCount.${usedConsumableItemId}`] = FieldValue.increment(1);
          } else {
              throw new Error(`您的背包中沒有「${consumableItem.name}」。`);
          }
      }

      if (user.lastParticipatedBattleId !== battleId) {
        userUpdateData['statistics.combat_participation_count'] = FieldValue.increment(1);
        userUpdateData.lastParticipatedBattleId = battleId;
      }
      
      if (playerParticipantData.hp <= 0 && user.hp > 0) { // Check previous HP state to count only once
        userUpdateData['statistics.combat_death_count'] = FieldValue.increment(1);
      }

      transaction.update(userRef, userUpdateData);


      // --- 5. Update Firestore Battle Document ---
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
      
      const updatedParticipants = {
          ...battle.participants,
          [userId]: updatedParticipantData
      };

      transaction.update(battleRef, { 
          monsters: updatedMonsters,
          participants: updatedParticipants,
      });
      
      // --- 6. Prepare Battle Log Entry (for RTDB) ---
      let logAction = consumableItem ? `使用「${consumableItem.name}」並` : '';
      const consolidatedLogMessage = `${user.roleName} ${logAction}對 ${targetMonster.name} 造成 ${finalPlayerDamage} 點傷害，並受到 ${finalMonsterDamage} 點反擊傷害。`;
      
      const logEntry = {
           encounterId: battleId,
           userId: userId,
           userFaction: user.factionId,
           logData: consolidatedLogMessage,
           timestamp: FieldValue.serverTimestamp(),
           turn: battle.turn, 
           type: 'player_attack',
           damage: finalPlayerDamage,
      };
      
      // Prepare data for achievement check after transaction
      updatedUserDataForCheck = { ...user };
      if (!updatedUserDataForCheck.statistics) updatedUserDataForCheck.statistics = {};
      
      updatedUserDataForCheck.statistics.combat_total_damage = (updatedUserDataForCheck.statistics.combat_total_damage || 0) + finalPlayerDamage;
      updatedUserDataForCheck.statistics.combat_action_count = (updatedUserDataForCheck.statistics.combat_action_count || 0) + 1;
      
      if (user.lastParticipatedBattleId !== battleId) {
          updatedUserDataForCheck.statistics.combat_participation_count = (updatedUserDataForCheck.statistics.combat_participation_count || 0) + 1;
          updatedUserDataForCheck.lastParticipatedBattleId = battleId;
      }
      if (playerParticipantData.hp <= 0 && user.hp > 0) { 
          updatedUserDataForCheck.statistics.combat_death_count = (updatedUserDataForCheck.statistics.combat_death_count || 0) + 1;
      }


      return { logMessage: consolidatedLogMessage, playerDamage: finalMonsterDamage, monsterDamage: finalPlayerDamage, logEntry, newMonsterHP, user, finalPlayerDamage };
    });
    
    // --- 7. Write HP to RTDB (outside transaction) ---
    await rtdbMonsterRef.set(newMonsterHP);


    // --- 8. Write to Realtime Database Log Buffer (outside transaction) ---
    if (logEntry) {
        const battleLogRtdbRef = rtdbAdmin.ref(`battle_buffer/${battleId}`);
        const rtdbLogEntry = { ...logEntry, timestamp: new Date().toISOString() };
        await battleLogRtdbRef.push(rtdbLogEntry);
    }
    
    // --- 9. Check for achievements (outside transaction) ---
    let unlockedTitles: string[] = [];
    if(updatedUserDataForCheck) {
        unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }

    return { success: true, logMessage, playerDamage, monsterDamage, unlockedTitles };
  } catch (error: any) {
    console.error('Attack failed:', error);
    return { success: false, error: error.message || '攻擊失敗，請稍後再試。' };
  }
}
