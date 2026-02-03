
'use server';

import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, CombatEncounter, CombatEffect, RtdbParticipant, ActiveBuff } from '@/lib/types';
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
  const rtdb = getAdminRtdb();
  
  let updatedUserDataForCheck: User | null = null;
  
  try {
    const participantRtdbRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);

    // 1. Initialize & get RTDB state
    let rtdbParticipant = await initializeParticipantInRtdb(battleId, userId);

    // 2. Read other necessary docs
    const [userSnap, itemSnap, battleSnap] = await Promise.all([
        db.collection('users').doc(userId).get(),
        db.collection('items').doc(itemId).get(),
        db.collection('combatEncounters').doc(battleId).get(),
    ]);
        
    if (!userSnap.exists) throw new Error('找不到您的角色資料。');
    if (!itemSnap.exists) throw new Error('找不到該道具。');
    if (!battleSnap.exists) throw new Error('找不到指定的戰場。');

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

    const item = itemSnap.data() as Item;
    const battle = battleSnap.data() as CombatEncounter;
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
    if (rtdbParticipant.currentHp <= 0) throw new Error('您的HP已歸零，無法使用道具。');
    
    const userItems = [...(user.items || [])];
    const itemIndex = userItems.indexOf(itemId);
    if (itemIndex === -1) throw new Error(`您的背包中沒有「${item.name}」。`);
    
    // 4. First Action Logic & Stat Snapshot
    if (!rtdbParticipant.isLocked) {
        const equippedItemIds = battle.participants?.[userId]?.equippedItems || [];
        const snapshotStats = await calculateStatsFromEquipment(db, user, equippedItemIds);
        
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

    // 5. Item Effect Logic
    let logMessages: string[] = [`${finalRoleName} 使用了「${item.name}」。`];
    let totalDamageDealtThisAction = 0;
    let zeroDamageOccurred = false;
    let currentHp = rtdbParticipant.currentHp;
    const activeBuffs = rtdbParticipant.buffs || [];
    const rtdbMonsterHpUpdates: { [monsterId: string]: number } = {};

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
            case 'CHANCE_DMG':
                 if (!targetMonsterId) throw new Error('此道具需要指定一個目標。');
                const targetIndex = battle.monsters.findIndex(m => m.monsterId === targetMonsterId);
                if (targetIndex === -1) throw new Error('找不到指定的目標。');
                
                const monsterHpSnap = await rtdb.ref(`battle_state/${battleId}/monsters/${targetMonsterId}`).get();
                const currentMonsterHp = monsterHpSnap.exists() ? monsterHpSnap.val() : battle.monsters[targetIndex].hp;

                if (currentMonsterHp <= 0) throw new Error('目標已經被擊敗了。');
                
                const damage = effect.value;
                if (damage === 0) zeroDamageOccurred = true;

                totalDamageDealtThisAction += damage;
                const newHp = Math.max(0, currentMonsterHp - damage);
                rtdbMonsterHpUpdates[targetMonsterId] = newHp;
                logMessages.push(`對 ${battle.monsters[targetIndex].name} 造成了 ${damage} 點傷害。`);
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
    
    // 6. Prepare & Execute Updates
    userItems.splice(itemIndex, 1);
    
    const rtdbUpdates = {
      ...rtdbParticipant,
      currentHp: currentHp,
      buffs: activeBuffs,
    };
    await participantRtdbRef.set(rtdbUpdates);

    for (const monsterId in rtdbMonsterHpUpdates) {
        await rtdb.ref(`battle_state/${battleId}/monsters/${monsterId}`).set(rtdbMonsterHpUpdates[monsterId]);
    }

    const currentUsageCount = (user.stats?.item_usage_count?.[itemId] || 0) + 1;
    let currentZeroDmgCount = (user.stats?.item_zero_damage_count?.[itemId] || 0);
    if (zeroDamageOccurred) currentZeroDmgCount += 1;

    const userUpdateData: {[key: string]: any} = {
        items: userItems,
        [`stats.item_usage_count.${itemId}`]: currentUsageCount,
        lastBattleActionTime: FieldValue.serverTimestamp(),
        battleLock: battle.id
    };
    if (zeroDamageOccurred) userUpdateData[`stats.item_zero_damage_count.${itemId}`] = currentZeroDmgCount;

    await db.collection('users').doc(userId).update(userUpdateData);
    
    // Log entry
    const finalLogMessage = logMessages.join(' ');
    const logEntry: any = {
        encounterId: battleId, userId, 
        userFaction: finalFactionId,
        roleName: finalRoleName,
        logData: finalLogMessage,
        timestamp: new Date().toISOString(), turn: battle.turn, type: 'item_used', itemId,
    };
    if (totalDamageDealtThisAction > 0) logEntry.damage = totalDamageDealtThisAction;
    await rtdb.ref(`battle_buffer/${battleId}`).push(logEntry);

    // Achievement Check
    updatedUserDataForCheck = { ...user, stats: { ...user.stats } };
    if (!updatedUserDataForCheck.stats!.item_usage_count) updatedUserDataForCheck.stats!.item_usage_count = {};
    if (!updatedUserDataForCheck.stats!.item_zero_damage_count) updatedUserDataForCheck.stats!.item_zero_damage_count = {};
    updatedUserDataForCheck.stats!.item_usage_count[itemId] = currentUsageCount;
    if(zeroDamageOccurred) updatedUserDataForCheck.stats!.item_zero_damage_count[itemId] = currentZeroDmgCount;

    const unlockedTitles = await checkAndAwardAchievements(userId, updatedUserDataForCheck);
    
    return { success: true, logMessage: finalLogMessage, unlockedTitles };

  } catch (error: any) {
    console.error('Item usage failed:', error);
    return { success: false, error: error.message || '使用道具失敗，請稍後再試。' };
  }
}
