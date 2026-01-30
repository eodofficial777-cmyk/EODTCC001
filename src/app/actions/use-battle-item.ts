
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, Participant, ActiveBuff, Monster, CombatEffect, AttributeEffect } from '@/lib/types';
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
    unlockedTitles?: string[];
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
  
  let updatedUserDataForCheck: User | null = null;
  
  try {
    
    // Pre-fetch data to calculate max HP
    const userSnap = await userRef.get();
    if (!userSnap.exists) throw new Error('找不到您的角色資料。');
    const user = userSnap.data() as User;

    const battleSnap = await battleRef.get();
    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');
    const battle = battleSnap.data() as CombatEncounter;
    
    const participant = battle.participants?.[userId];
    const equippedItemIds = participant?.equippedItems || [];

    let maxHP = user.attributes.hp;
    if (equippedItemIds.length > 0) {
        const itemDocs = await Promise.all(equippedItemIds.map(id => db.collection('items').doc(id).get()));
        itemDocs.forEach(itemDoc => {
            if (itemDoc.exists) {
                const itemData = itemDoc.data() as Item;
                itemData.effects?.forEach(eff => {
                    const effect = eff as AttributeEffect;
                    if(effect.attribute === 'hp' && effect.operator === '+') {
                        maxHP += Number(effect.value);
                    }
                });
            }
        });
    }

    const { logMessage, logEntry, rtdbHpUpdates } = await db.runTransaction(async (transaction) => {
        const userDoc = await transaction.get(userRef);
        const itemDoc = await transaction.get(itemRef);
        const battleDoc = await transaction.get(battleRef);
        
        const user = userDoc.data() as User;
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
        
        const isFirstAction = !user.battleLock;
        if (isFirstAction) {
            participant.hp = maxHP;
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
        let zeroDamageOccurred = false;

        for (const effect of item.effects as CombatEffect[]) {
            const roll = Math.random() * 100;
            if (roll > (effect.probability || 100)) {
                logMessages.push(`但什麼也沒發生...`);
                continue;
            }

            switch(effect.effectType) {
                case 'HEAL':
                    participant.hp = Math.min(maxHP, participant.hp + effect.value);
                    logMessages.push(formatEffectLog(effect));
                    break;
                case 'COST':
                    participant.hp = Math.max(0, participant.hp - effect.value);
                    logMessages.push(formatEffectLog(effect));
                    break;
                case 'DIRECT_DMG':
                case 'CHANCE_DMG':
                     if (!targetMonsterId) throw new Error('此道具需要指定一個目標。');
                    const targetIndex = monsters.findIndex(m => m.monsterId === targetMonsterId);
                    if (targetIndex === -1) throw new Error('找不到指定的目標。');
                    if (monsters[targetIndex].hp <= 0) throw new Error('目標已經被擊敗了。');
                    
                    const damage = effect.value;
                    if (damage === 0) {
                        zeroDamageOccurred = true;
                    }
                    totalDamageDealtThisAction += damage;
                    const newHp = Math.max(0, monsters[targetIndex].hp - damage);
                    monsters[targetIndex].hp = newHp;
                    rtdbHpUpdates[targetMonsterId] = newHp;
                    logMessages.push(`對 ${monsters[targetIndex].name} 造成了 ${damage} 點傷害。`);
                    break;
                case 'ATK_BUFF':
                case 'DEF_BUFF':
                case 'ATK_DEBUFF':
                case 'DEF_DEBUFF':
                    if(effect.duration && effect.duration > 0) {
                        const newBuff: ActiveBuff = { ...effect, turnsLeft: effect.duration };
                        activeBuffs.push(newBuff);
                         logMessages.push(formatEffectLog(effect));
                    }
                    break;
            }
        }
        
        userItems.splice(itemIndex, 1);
        
        const currentUsageCount = (user.stats?.item_usage_count?.[itemId] || 0) + 1;
        let currentZeroDmgCount = (user.stats?.item_zero_damage_count?.[itemId] || 0);
        if (zeroDamageOccurred) {
            currentZeroDmgCount += 1;
        }

        const userUpdateData: {[key: string]: any} = {
            items: userItems,
            [`stats.item_usage_count.${itemId}`]: currentUsageCount,
            lastBattleActionTime: FieldValue.serverTimestamp()
        };

        if (zeroDamageOccurred) {
            userUpdateData[`stats.item_zero_damage_count.${itemId}`] = currentZeroDmgCount;
        }
        
        if (!user.battleLock) {
            userUpdateData.battleLock = battleId;
        }

        transaction.update(userRef, userUpdateData);

        updatedUserDataForCheck = { ...user };
        if (!updatedUserDataForCheck.stats) updatedUserDataForCheck.stats = {};
        if (!updatedUserDataForCheck.stats.item_usage_count) updatedUserDataForCheck.stats.item_usage_count = {};
        if (!updatedUserDataForCheck.stats.item_zero_damage_count) updatedUserDataForCheck.stats.item_zero_damage_count = {};
        
        updatedUserDataForCheck.stats.item_usage_count[itemId] = currentUsageCount;
        if(zeroDamageOccurred) {
            updatedUserDataForCheck.stats.item_zero_damage_count[itemId] = currentZeroDmgCount;
        }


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
    console.error('Item usage failed:', error);
    return { success: false, error: error.message || '使用道具失敗，請稍後再試。' };
  }
}
