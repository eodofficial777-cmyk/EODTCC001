
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, CombatEffect, RtdbParticipant, ActiveBuff } from '@/lib/types';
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
    return { success: false, error: '缺少必要的使用道具資訊。', logMessage: '道具使用發生錯誤' };
  }

  const db = getAdminDb();
  const rtdb = getAdminRtdb();
  
  let updatedUserDataForCheck: User | null = null;
  
  try {
    const participantRtdbRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    
    const [userSnap, itemSnap, battleSnap] = await Promise.all([
        db.collection('users').doc(userId).get(),
        db.collection('items').doc(itemId).get(),
        db.collection('combatEncounters').doc(battleId).get(),
    ]);
        
    if (!userSnap.exists) throw new Error('找不到您的角色資料。');
    if (!itemSnap.exists) throw new Error('找不到該道具。');
    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');

    const user = userSnap.data() as User;
    const item = itemSnap.data() as Item;
    const battle = battleSnap.data() as CombatEncounter;

    const { data: gameData, error: gameDataError } = await getGameData({ factionId: user.factionId, raceId: user.raceId });
    if (gameDataError) throw new Error(gameDataError);
    const allItems = gameData?.items || [];
    const playerSkills = gameData?.skills || [];

    let rtdbParticipant = await initializeParticipantInRtdb(battleId, userId, user, battle, allItems, playerSkills);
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
    if (rtdbParticipant.currentHp <= 0) throw new Error('您的HP已歸零，無法使用道具。');
    
    const userItems = [...(user.items || [])];
    const itemIndex = userItems.indexOf(itemId);
    if (itemIndex === -1) throw new Error(`您的背包中沒有「${item.name}」。`);
    
    if (!rtdbParticipant.isLocked) {
        const equippedItemIds = battle.participants?.[userId]?.equippedItems || [];
        const snapshotStats = await calculateStatsFromEquipment(user, equippedItemIds, allItems);
        
        rtdbParticipant.snapshotStats = snapshotStats;
        if (rtdbParticipant.currentHp === undefined) {
          rtdbParticipant.currentHp = snapshotStats.maxHp;
        }
        rtdbParticipant.isLocked = true;
        
        const fsParticipantUpdate = { [`participants.${userId}.isEquipmentLocked`]: true };
        await db.collection('combatEncounters').doc(battleId).update(fsParticipantUpdate);
    }
    
    const snapshotStats = rtdbParticipant.snapshotStats;
    if (!snapshotStats) throw new Error("Participant stats snapshot not found.");

    let logMessages: string[] = [`${finalRoleName} 使用了「${item.name}」。`];
    let totalDamageDealtThisAction = 0;
    let zeroDamageOccurred = false;
    let currentHp = rtdbParticipant.currentHp;
    const activeBuffs = rtdbParticipant.buffs || [];
    
    let currentTotalAtk = snapshotStats.atk;
    if (snapshotStats.diceAtk && Array.isArray(snapshotStats.diceAtk)) {
        snapshotStats.diceAtk.forEach(dice => currentTotalAtk += rollDice(dice));
    }

    for (const effect of item.effects as CombatEffect[]) {
        const roll = Math.random() * 100;
        if (roll > (effect.probability || 100)) {
            logMessages.push(`但什麼也沒發生...`);
            continue;
        }

        switch(effect.effectType) {
            case 'HEAL':
                currentHp = Math.min(currentHp + effect.value, snapshotStats.maxHp);
                logMessages.push(formatEffectLog(effect));
                break;
            case 'COST':
                currentHp = Math.max(0, currentHp - effect.value);
                logMessages.push(formatEffectLog(effect));
                break;
            case 'DIRECT_DMG':
            case 'CHANCE_DMG': {
                if (!targetMonsterId) throw new Error('此道具需要指定一個目標。');
                
                let dmg = Number(effect.value);
                if (dmg < 10) { dmg = Math.round(currentTotalAtk * dmg); }
                if (dmg === 0) zeroDamageOccurred = true;

                if (dmg > 0) {
                    const monsterRef = rtdb.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`);
                    await monsterRef.transaction((currentMonsterHp) => (currentMonsterHp || 0) - dmg < 0 ? 0 : (currentMonsterHp || 0) - dmg);
                    totalDamageDealtThisAction += dmg;
                }
                logMessages.push(`對災獸造成了 ${dmg} 點傷害。`);
                break;
            }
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
    
    const rtdbUpdates = {
      ...rtdbParticipant,
      currentHp: currentHp,
      buffs: activeBuffs,
    };
    await participantRtdbRef.set(rtdbUpdates);

    const currentUsageCount = (user.stats?.item_usage_count?.[itemId] || 0) + 1;
    let currentZeroDmgCount = (user.stats?.item_zero_damage_count?.[itemId] || 0);
    if (zeroDamageOccurred) currentZeroDmgCount += 1;

    const userUpdateData: {[key: string]: any} = {
        items: userItems,
        [`stats.item_usage_count.${itemId}`]: currentUsageCount,
        battleLock: battle.id,
        lastBattleActionTime: FieldValue.serverTimestamp(),
    };
    if (zeroDamageOccurred) userUpdateData[`stats.item_zero_damage_count.${itemId}`] = currentZeroDmgCount;
    if (totalDamageDealtThisAction > 0) {
        userUpdateData['stats.combat_total_damage'] = FieldValue.increment(totalDamageDealtThisAction);
        userUpdateData['stats.combat_action_count'] = FieldValue.increment(1);
    }

    await db.collection('users').doc(userId).update(userUpdateData);
    
    const finalLogMessage = logMessages.join(' ');
    const logEntry: any = {
        encounterId: battleId, userId, 
        userFaction: finalFactionId,
        userOriginalFaction: originalFactionId,
        roleName: finalRoleName,
        logData: finalLogMessage,
        timestamp: new Date().toISOString(), turn: battle.turn, type: 'item_used', itemId,
        damage: totalDamageDealtThisAction > 0 ? totalDamageDealtThisAction : null
    };
    await rtdb.ref(`battle_buffer/${battleId}`).push(logEntry);

    updatedUserDataForCheck = { ...user, stats: { ...user.stats } };
    if (!updatedUserDataForCheck.stats!.item_usage_count) updatedUserDataForCheck.stats!.item_usage_count = {};
    if (!updatedUserDataForCheck.stats!.item_zero_damage_count) updatedUserDataForCheck.stats!.item_zero_damage_count = {};
    updatedUserDataForCheck.stats!.item_usage_count[itemId] = currentUsageCount;
    if(zeroDamageOccurred) updatedUserDataForCheck.stats!.item_zero_damage_count[itemId] = currentZeroDmgCount;
    if (totalDamageDealtThisAction > 0) {
        updatedUserDataForCheck.stats!.combat_total_damage = (user.stats?.combat_total_damage || 0) + totalDamageDealtThisAction;
        updatedUserDataForCheck.stats!.combat_action_count = (user.stats?.combat_action_count || 0) + 1;
    }

    const unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    
    return { success: true, logMessage: finalLogMessage, unlockedTitles };

  } catch (error: any) {
    console.error('Item usage failed:', error);
    return { success: false, error: error.message || '使用道具時發生未知錯誤。', logMessage: '道具使用發生錯誤' };
  }
}
