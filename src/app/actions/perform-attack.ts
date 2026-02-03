
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, Monster, ActiveBuff, Participant, AttributeEffect } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';
import { checkAndAwardAchievements } from './utils/achievement-checker';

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
  const { userId, battleId, targetMonsterId, equippedItemIds, supportedFaction } = payload;
  if (!userId || !battleId || !targetMonsterId) {
    return { success: false, error: '缺少必要的戰鬥資訊。' };
  }

  const db = getAdminDb();
  const rtdbAdmin = getAdminRtdb();
  const userRef = db.collection('users').doc(userId);
  const battleRef = db.collection('combatEncounters').doc(battleId);
  const rtdbMonsterRef = rtdbAdmin.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);
  
  let updatedUserDataForCheck: User | null = null;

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
      
      // --- PHASE 3: LOCKING & SNAPSHOTTING LOGIC START ---
      let isFirstAction = false;
      let snapshotStats = playerParticipantData?.snapshotStats;

      if (!playerParticipantData || !playerParticipantData.isEquipmentLocked) {
          isFirstAction = true;
          
          // Calculate stats for snapshot
          let maxHP = user.attributes.hp;
          let baseAtk = user.attributes.atk;
          let baseDef = user.attributes.def;

          // Fetch items for accurate snapshot calculation
          if (equippedItemIds && equippedItemIds.length > 0) {
              const itemRefs = equippedItemIds.map(id => db.collection('items').doc(id));
              const itemDocs = await Promise.all(itemRefs.map(ref => transaction.get(ref)));
              
              itemDocs.forEach(doc => {
                  if (doc.exists) {
                      const item = doc.data() as Item;
                      item.effects?.forEach(eff => {
                          const effect = eff as AttributeEffect;
                          if (effect.attribute === 'hp' && effect.operator === '+') maxHP += Number(effect.value);
                          // Note: ATK and DEF from items are usually dynamic (dice) or additive in damage formula, 
                          // but if there are flat base stat increases, they should be added here.
                          // Assuming current item structure mostly affects calculated damage/defense, not base stat mutation except HP.
                          // If items permanently boost base stats, that logic should be here.
                          // For now, we only strictly snapshot MaxHP for the healing limit. 
                          // ATK/DEF are snapshots of BASE stats.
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

      if (!playerParticipantData) {
        playerParticipantData = {
          hp: snapshotStats!.maxHp, // Initialize with snapshot MaxHP
          roleName: user.roleName,
          factionId: user.factionId,
          equippedItems: equippedItemIds,
          activeBuffs: [],
          skillCooldowns: {},
          isEquipmentLocked: true, // Lock immediately
          snapshotStats: snapshotStats,
        };
      } else if (isFirstAction) {
           playerParticipantData.isEquipmentLocked = true;
           playerParticipantData.snapshotStats = snapshotStats;
           // Ensure equipped items are consistent with what was passed/used for snapshot
           playerParticipantData.equippedItems = equippedItemIds;
      }
      
      // Use Snapshot MaxHP for all logic
      const effectiveMaxHp = playerParticipantData.snapshotStats?.maxHp || user.attributes.hp;

      // --- PHASE 3 END ---


      playerParticipantData.activeBuffs = playerParticipantData.activeBuffs || [];
      playerParticipantData.skillCooldowns = playerParticipantData.skillCooldowns || {};

      if (playerParticipantData.hp <= 0) throw new Error('您的HP已歸零，無法行動。');
      const hpBeforeAttack = playerParticipantData.hp;

      // --- REVISED DAMAGE CALCULATION ---
      // ALWAYS use the locked equipped items from participant data if not first action, 
      // but we just updated participant data to have the locked items if it was first action.
      // So we can safely use playerParticipantData.equippedItems.

      const currentEquippedItemIds = playerParticipantData.equippedItems || [];
      const itemRefs = currentEquippedItemIds.map(id => db.collection('items').doc(id));
      const itemDocs = await Promise.all(itemRefs.map(ref => transaction.get(ref)));
      const equippedItems = itemDocs.map(doc => doc.data() as Item).filter(Boolean);

      const baseAtk = playerParticipantData.snapshotStats?.atk || user.attributes.atk; // Use snapshot
      let flatAtkBonus = 0;
      let atkMultiplier = 1.0;
      const diceAtkStrings: string[] = [];

      equippedItems.forEach(item => {
        item.effects?.forEach(effect => {
          if ('attribute' in effect && effect.attribute === 'atk') {
            const attrEffect = effect as AttributeEffect;
            if (attrEffect.operator === '+') flatAtkBonus += Number(attrEffect.value);
            else if (attrEffect.operator === '*') atkMultiplier *= Number(attrEffect.value);
            else if (attrEffect.operator === 'd') diceAtkStrings.push(String(attrEffect.value));
          }
        });
      });

      (playerParticipantData.activeBuffs || []).forEach(buff => {
        if (buff.effectType === 'ATK_BUFF') atkMultiplier += Number(buff.value);
        if (buff.effectType === 'ATK_DEBUFF') atkMultiplier -= Number(buff.value);
      });
      
      const totalDiceDamage = diceAtkStrings.reduce((sum, diceString) => sum + parseDice(diceString), 0);

      const finalPlayerDamage = Math.round((baseAtk + flatAtkBonus + totalDiceDamage) * Math.max(0, atkMultiplier));
      const newMonsterHP = Math.max(0, targetMonster.hp - finalPlayerDamage);
      targetMonster.hp = newMonsterHP;

      const baseDef = playerParticipantData.snapshotStats?.def || user.attributes.def; // Use snapshot
      let flatDefBonus = 0;
      const diceDefStrings: string[] = [];
      
      equippedItems.forEach(item => {
        item.effects?.forEach(effect => {
          if ('attribute' in effect && effect.attribute === 'def') {
            const attrEffect = effect as AttributeEffect;
            if (attrEffect.operator === '+') flatDefBonus += Number(attrEffect.value);
            if (attrEffect.operator === 'd') diceDefStrings.push(String(attrEffect.value));
          }
        });
      });
      
      const totalDiceDef = diceDefStrings.reduce((sum, diceString) => sum + parseDice(diceString), 0);
      const finalPlayerDef = baseDef + flatDefBonus + totalDiceDef;
      
      let incomingDamageMultiplier = 1.0;
      (playerParticipantData.activeBuffs || []).forEach(buff => {
        if (buff.effectType === 'DEF_BUFF') incomingDamageMultiplier -= Number(buff.value);
        if (buff.effectType === 'DEF_DEBUFF') incomingDamageMultiplier += Number(buff.value);
      });

      const monsterRawDamage = parseMonsterAtk(targetMonster.atk);
      const finalMonsterDamage = Math.round(Math.max(0, monsterRawDamage - finalPlayerDef) * Math.max(0, incomingDamageMultiplier));
      
      // Apply Damage
      playerParticipantData.hp = Math.max(0, playerParticipantData.hp - finalMonsterDamage);
      
      // Ensure HP doesn't exceed MaxHP (though attack only reduces HP usually, good practice)
      playerParticipantData.hp = Math.min(playerParticipantData.hp, effectiveMaxHp);

      const updatedBuffs = (playerParticipantData.activeBuffs || [])
        .map(buff => ({ ...buff, turnsLeft: buff.turnsLeft - 1 }))
        .filter(buff => buff.turnsLeft > 0);
        
      const updatedCooldowns = { ...playerParticipantData.skillCooldowns };
      for (const skillId in updatedCooldowns) {
        updatedCooldowns[skillId] = Math.max(0, updatedCooldowns[skillId] - 1);
      }

      const userUpdateData: { [key: string]: any } = {
        'stats.combat_total_damage': FieldValue.increment(finalPlayerDamage),
        'stats.combat_action_count': FieldValue.increment(1),
        'lastBattleActionTime': FieldValue.serverTimestamp()
      };

      if (!user.battleLock) {
        userUpdateData.battleLock = battleId;
      }

      if (user.lastParticipatedBattleId !== battleId) {
        userUpdateData['stats.combat_participation_count'] = FieldValue.increment(1);
        userUpdateData.lastParticipatedBattleId = battleId;
      }
      
      if (hpBeforeAttack > 0 && playerParticipantData.hp <= 0) { 
        userUpdateData['stats.combat_death_count'] = FieldValue.increment(1);
      }

      transaction.update(userRef, userUpdateData);
      
      // Prepare data for achievement check
      updatedUserDataForCheck = { ...user };
      if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
      updatedUserDataForCheck.stats.combat_total_damage = (user.stats?.combat_total_damage || 0) + finalPlayerDamage;
      updatedUserDataForCheck.stats.combat_action_count = (user.stats?.combat_action_count || 0) + 1;
      if (user.lastParticipatedBattleId !== battleId) {
        updatedUserDataForCheck.stats.combat_participation_count = (user.stats?.combat_participation_count || 0) + 1;
      }
       if (hpBeforeAttack > 0 && playerParticipantData.hp <= 0) {
        updatedUserDataForCheck.stats.combat_death_count = (user.stats?.combat_death_count || 0) + 1;
      }


      const updatedMonsters = [...battle.monsters];
      updatedMonsters[targetMonsterIndex] = targetMonster;
      
      const updatedParticipantData: Participant = {
        ...playerParticipantData,
        hp: playerParticipantData.hp,
        equippedItems: playerParticipantData.equippedItems, // Ensure consistent with locked items
        activeBuffs: updatedBuffs,
        skillCooldowns: updatedCooldowns,
        isEquipmentLocked: true, // Ensure this is saved
        snapshotStats: playerParticipantData.snapshotStats, // Ensure this is saved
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
    
    let unlockedTitles: string[] = [];
    if (updatedUserDataForCheck) {
      unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    }
    
    return { success: true, logMessage, playerDamage, monsterDamage, unlockedTitles };
  } catch (error: any)
{
    console.error('Attack failed:', error);
    return { success: false, error: error.message || '攻擊失敗，請稍後再試。' };
  }
}
