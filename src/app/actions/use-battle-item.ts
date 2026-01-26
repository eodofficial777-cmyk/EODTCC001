
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, Participant, ActiveBuff, Monster, TriggeredEffect } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';

const BATTLE_COOLDOWN_SECONDS = 20;

// Helper function to parse dice notation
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
function parseValue(value: string | number | undefined): number {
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


interface UseItemPayload {
  userId: string;
  battleId: string;
  itemId: string;
  targetMonsterId?: string;
}

export interface UseItemResult {
    success: boolean;
    error?: string;
    logMessage?: string;
}

export async function useBattleItem(payload: UseItemPayload): Promise<UseItemResult> {
  const { userId, battleId, itemId, targetMonsterId } = payload;
  if (!userId || !battleId || !itemId) {
    return { success: false, error: '缺少必要的使用道具資訊。' };
  }

  const db = getAdminDb();
  const rtdbAdmin = getAdminRtdb();
  const userRef = db.collection('users').doc(userId);
  const itemRef = db.collection('items').doc(itemId);
  const battleRef = db.collection('combatEncounters').doc(battleId);
  
  try {
    const { logMessage, logEntry, rtdbHpUpdates } = await db.runTransaction(async (transaction) => {
        const userDoc = await transaction.get(userRef);
        const itemDoc = await transaction.get(itemRef);
        const battleDoc = await transaction.get(battleRef);

        if (!userDoc.exists) throw new Error('找不到您的角色資料。');
        if (!itemDoc.exists) throw new Error('找不到指定的道具。');
        if (!battleDoc.exists) throw new Error('找不到指定的戰場。');

        let user = userDoc.data() as User;
        const item = itemDoc.data() as Item;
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
        
        let participant = battle.participants?.[userId];
        if (!participant) {
            participant = { hp: user.attributes.hp, roleName: user.roleName, factionId: user.factionId, equippedItems: [], activeBuffs: [], skillCooldowns: {} };
        }
        
        if (participant.hp <= 0) throw new Error('您的HP已歸零，無法使用道具。');
        
        const userItems = [...(user.items || [])];
        const itemIndex = userItems.indexOf(itemId);
        if (itemIndex === -1) throw new Error(`您的背包中沒有「${item.name}」。`);

        let logMessages: string[] = [`${user.roleName} 使用了「${item.name}」。`];
        const monsters = [...battle.monsters];
        const activeBuffs = [...(participant.activeBuffs || [])];
        let totalDamageDealtThisAction = 0;
        const rtdbHpUpdates: { [monsterId: string]: number } = {};

        for (const effect of item.effects as TriggeredEffect[]) {
            if (effect.trigger !== 'on_use') continue;
            
            const roll = Math.random() * 100;
            if (roll > parseValue(effect.probability)) {
                logMessages.push(`但什麼也沒發生...`);
                continue;
            }

            switch(effect.effectType) {
                case 'hp_recovery':
                    participant.hp = Math.min(user.attributes.hp, participant.hp + parseValue(effect.value));
                    logMessages.push(`恢復了 ${effect.value} 點 HP。`);
                    break;
                case 'hp_cost':
                    participant.hp = Math.max(0, participant.hp - parseValue(effect.value));
                    logMessages.push(`消耗了 ${effect.value} 點 HP。`);
                    break;
                case 'damage_enemy':
                    if (!targetMonsterId) throw new Error('此道具需要指定一個目標。');
                    const targetIndex = monsters.findIndex(m => m.monsterId === targetMonsterId);
                    if (targetIndex === -1) throw new Error('找不到指定的目標。');
                    if (monsters[targetIndex].hp <= 0) throw new Error('目標已經被擊敗了。');
                    
                    const damage = parseValue(effect.value);
                    totalDamageDealtThisAction += damage;
                    const newHp = Math.max(0, monsters[targetIndex].hp - damage);
                    monsters[targetIndex].hp = newHp;
                    rtdbHpUpdates[targetMonsterId] = newHp;
                    logMessages.push(`對 ${monsters[targetIndex].name} 造成了 ${damage} 點傷害。`);
                    break;
                case 'atk_buff':
                case 'def_buff':
                    if(effect.duration && Number(effect.duration) > 0) {
                        const newBuff: ActiveBuff = { ...effect, turnsLeft: Number(effect.duration) };
                        activeBuffs.push(newBuff);
                         logMessages.push(`獲得了 ${effect.effectType === 'atk_buff' ? '攻擊' : '防禦'} 增益效果，持續 ${effect.duration} 回合。`);
                    }
                    break;
            }
        }
        
        userItems.splice(itemIndex, 1);
        const userUpdateData: {[key: string]: any} = {
            items: userItems,
            [`itemUseCount.${itemId}`]: FieldValue.increment(1),
            lastBattleActionTime: FieldValue.serverTimestamp()
        };
        transaction.update(userRef, userUpdateData);

        transaction.update(battleRef, {
            monsters,
            [`participants.${userId}`]: {
              ...participant,
              activeBuffs,
            },
        });
        
        const finalLogMessage = logMessages.join(' ');
        
        const logData: any = {
            encounterId: battleId,
            userId: userId,
            userFaction: user.factionId,
            logData: finalLogMessage,
            timestamp: FieldValue.serverTimestamp(),
            turn: battle.turn,
            type: 'item_used',
            itemId,
        };

        if (totalDamageDealtThisAction > 0) {
            logData.damage = totalDamageDealtThisAction;
        }

        const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
        transaction.set(activityLogRef, {
            id: activityLogRef.id,
            userId,
            timestamp: FieldValue.serverTimestamp(),
            description: `在戰鬥中使用了「${item.name}」`,
            change: `消耗 1 個 ${item.name}`,
        });
        
        return { logMessage: finalLogMessage, logEntry: logData, rtdbHpUpdates };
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
    console.error('Item usage failed:', error);
    return { success: false, error: error.message || '使用道具失敗，請稍後再試。' };
  }
}
