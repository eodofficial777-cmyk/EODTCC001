
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { CombatLog, Title, User, Item, RewardPayload as SingleRewardPayload } from '@/lib/types';
import { FieldValue, Transaction, DocumentReference } from 'firebase-admin/firestore';

interface ThresholdRewardTier {
    damageThreshold: number;
    titleId?: string;
    itemId?: string;
    honorPoints?: number;
    currency?: number;
}

interface AwardPayload {
  battleId: string;
  isPreview?: boolean; 
  thresholdRewards: ThresholdRewardTier[];
  topYeluPlayerReward: {
    enabled: boolean;
  } & SingleRewardPayload;
  topAssociationPlayerReward: {
    enabled: boolean;
  } & SingleRewardPayload;
   topWandererPlayerReward: {
    enabled: boolean;
  } & SingleRewardPayload;
}


async function awardSingleUser(
    transaction: Transaction, 
    userRef: DocumentReference,
    reward: SingleRewardPayload, 
    logMessage: string,
    dataNames: { itemName: string, titleName: string },
    db: FirebaseFirestore.Firestore
) {
    const userSnap = await transaction.get(userRef);
    if (!userSnap.exists) return;

    const user = userSnap.data() as User;
    const updates: { [key: string]: any } = {};
    const changeLog: string[] = [];

    if (reward.honorPoints) {
        updates.honorPoints = FieldValue.increment(reward.honorPoints);
        changeLog.push(`+${reward.honorPoints} 榮譽點`);
    }
    if (reward.currency) {
        updates.currency = FieldValue.increment(reward.currency);
        updates.totalCurrencyEarned = FieldValue.increment(reward.currency);
        changeLog.push(`+${reward.currency} 貨幣`);
    }
    if (reward.itemId) {
        updates.items = FieldValue.arrayUnion(reward.itemId);
        changeLog.push(`獲得道具「${dataNames.itemName || reward.itemId}」`);
    }
    if (reward.titleId) {
        updates.titles = FieldValue.arrayUnion(reward.titleId);
        changeLog.push(`獲得稱號「${dataNames.titleName || reward.titleId}」`);
    }
    
    if (Object.keys(updates).length > 0) {
        transaction.update(userRef, updates);
    }

    const activityLogRef = db.collection(`users/${user.id}/activityLogs`).doc();
    transaction.set(activityLogRef, {
        id: activityLogRef.id,
        userId: user.id,
        timestamp: FieldValue.serverTimestamp(),
        description: logMessage,
        change: changeLog.join(', ') || '系統紀錄'
    });
}


function parseDamageFromLog(logData: string): number {
    const damageMatch = logData.match(/造成 (\d+) 點傷害/);
    if (damageMatch && damageMatch[1]) {
        return parseInt(damageMatch[1], 10);
    }
    return 0;
}


export async function awardBattleDamageRewards(payload: AwardPayload): Promise<{ success: boolean; error?: string; message?: string, damageStats?: any[] }> {
  const db = getAdminDb();
  try {
    const { battleId, isPreview, thresholdRewards, topYeluPlayerReward, topAssociationPlayerReward, topWandererPlayerReward } = payload;

    if (!battleId) throw new Error('缺少戰場 ID。');

    const battleDoc = await db.collection('combatEncounters').doc(battleId).get();
    if (!battleDoc.exists) throw new Error('找不到指定的戰場資料。');
    const battleData = battleDoc.data()!;
    
    const damageSummary = battleData.damageSummary || {};

// Fallback: 如果是舊資料沒有 damageSummary，退回掃 logs
let damageStats: any[] = [];
if (Object.keys(damageSummary).length > 0) {
    damageStats = Object.entries(damageSummary).map(([userId, data]: [string, any]) => ({
        userId,
        roleName: data.roleName,
        factionId: data.factionId,
        totalDamage: data.totalDamage,
    })).sort((a, b) => b.totalDamage - a.totalDamage);
} else {
    // 舊戰場 fallback：保留原本掃 logs 的邏輯
    const logsSnapshot = await db.collection(`combatEncounters/${battleId}/combatLogs`).get();
    const logs = logsSnapshot.docs.map(d => d.data() as CombatLog);
    const damageByUser = new Map<string, { roleName: string; factionId: string; totalDamage: number }>();
    
    for (const log of logs) {
        if (log.userId) {
            let damageDealt = 0;
            if (log.damage && typeof log.damage === 'number' && log.damage > 0) {
                damageDealt = log.damage;
            } else if (log.logData) {
                damageDealt = parseDamageFromLog(log.logData);
            }
            if (damageDealt > 0) {
                const existingStat = damageByUser.get(log.userId);
                if (existingStat) {
                    existingStat.totalDamage += damageDealt;
                } else {
                    damageByUser.set(log.userId, {
                        roleName: log.roleName || '未知玩家',
                        factionId: log.userOriginalFaction || log.userFaction || 'wanderer',
                        totalDamage: damageDealt,
                    });
                }
            }
        }
    }
    
    damageStats = Array.from(damageByUser.entries()).map(([userId, data]) => ({
        userId,
        roleName: data.roleName,
        factionId: data.factionId,
        totalDamage: data.totalDamage,
    })).sort((a, b) => b.totalDamage - a.totalDamage);
}

    if (isPreview) {
        return { success: true, damageStats };
    }

    const allRewardPayloads = [topYeluPlayerReward, topAssociationPlayerReward, topWandererPlayerReward, ...thresholdRewards];
    const uniqueTitleIds = [...new Set(allRewardPayloads.map(r => r.titleId).filter(Boolean))] as string[];
    const uniqueItemIds = [...new Set(allRewardPayloads.map(r => r.itemId).filter(Boolean))] as string[];
    
    const titleDocs = uniqueTitleIds.length > 0 ? await Promise.all(uniqueTitleIds.map(id => db.collection('titles').doc(id).get())) : [];
    const itemDocs = uniqueItemIds.length > 0 ? await Promise.all(uniqueItemIds.map(id => db.collection('items').doc(id).get())) : [];

    const titleNames = new Map(titleDocs.map(d => [d.id, (d.data() as Title)?.name || '']));
    const itemNames = new Map(itemDocs.map(d => [d.id, (d.data() as Item)?.name || '']));

    let messages: string[] = [];
    
    if (thresholdRewards && thresholdRewards.length > 0) {
      const sortedThresholds = [...thresholdRewards].sort((a, b) => b.damageThreshold - a.damageThreshold);
      let awardedUsersCount = 0;

      for (const userStat of damageStats) {
        if (userStat.totalDamage <= 0) continue;

        try {
          let transactionMade = false;
          await db.runTransaction(async transaction => {
            const userRef = db.collection('users').doc(userStat.userId);
            const userSnap = await transaction.get(userRef);
            if (!userSnap.exists) return;
            const user = userSnap.data() as User;
            
            const qualifyingTiers = sortedThresholds.filter(tier => userStat.totalDamage >= tier.damageThreshold);
            if (qualifyingTiers.length === 0) return;

            const updates: { [key: string]: any } = {};
            const changeLogItems: string[] = [];
            let totalHonor = 0;
            let totalCurrency = 0;
            const itemsToAdd = new Set<string>();
            const titlesToAdd = new Set<string>();

            qualifyingTiers.forEach(tier => {
                totalHonor += tier.honorPoints || 0;
                totalCurrency += tier.currency || 0;
                if (tier.itemId) itemsToAdd.add(tier.itemId);
                if (tier.titleId && !user.titles.includes(tier.titleId)) titlesToAdd.add(tier.titleId);
            });

            if (totalHonor > 0) {
                updates.honorPoints = FieldValue.increment(totalHonor);
                changeLogItems.push(`+${totalHonor} 榮譽點`);
            }
            if (totalCurrency > 0) {
                updates.currency = FieldValue.increment(totalCurrency);
                updates.totalCurrencyEarned = FieldValue.increment(totalCurrency);
                changeLogItems.push(`+${totalCurrency} 貨幣`);
            }
            if (itemsToAdd.size > 0) {
                updates.items = FieldValue.arrayUnion(...Array.from(itemsToAdd));
                const itemNamesStr = Array.from(itemsToAdd).map(id => itemNames.get(id) || id).join(', ');
                changeLogItems.push(`獲得道具: ${itemNamesStr}`);
            }
            if (titlesToAdd.size > 0) {
                updates.titles = FieldValue.arrayUnion(...Array.from(titlesToAdd));
                const titleNamesStr = Array.from(titlesToAdd).map(id => titleNames.get(id) || id).join(', ');
                changeLogItems.push(`獲得稱號: ${titleNamesStr}`);
            }

            if (Object.keys(updates).length > 0) {
                transactionMade = true;
                transaction.update(userRef, updates);
                const activityLogRef = db.collection(`users/${userStat.userId}/activityLogs`).doc();
                transaction.set(activityLogRef, {
                    id: activityLogRef.id,
                    userId: userStat.userId,
                    timestamp: FieldValue.serverTimestamp(),
                    description: `在戰役「${battleData.name}」中達成傷害條件`,
                    change: changeLogItems.join(', ')
                });
            }
          });

          if(transactionMade) awardedUsersCount++;

        } catch (e: any) {
          messages.push(`為 ${userStat.roleName} 發放傷害達標獎勵時失敗: ${e.message}`);
          console.error(`Failed to award threshold rewards to ${userStat.userId}:`, e.message);
        }
      }
      if(awardedUsersCount > 0) {
        messages.push(`已為 ${awardedUsersCount} 位達成傷害條件的玩家發放獎勵。`);
      } else {
        messages.push(`沒有玩家達成任何傷害條件。`);
      }
    }


    const yeluPlayers = damageStats.filter(p => p.factionId === 'yelu');
    const associationPlayers = damageStats.filter(p => p.factionId === 'association');
    const wandererPlayers = damageStats.filter(p => p.factionId === 'wanderer');

    const topYeluPlayer = yeluPlayers.length > 0 ? yeluPlayers[0] : undefined;
    const topAssociationPlayer = associationPlayers.length > 0 ? associationPlayers[0] : undefined;
    const topWandererPlayer = wandererPlayers.length > 0 ? wandererPlayers[0] : undefined;

    const mvpAwards = [
      { condition: topYeluPlayerReward.enabled && topYeluPlayer, player: topYeluPlayer, reward: topYeluPlayerReward, label: `夜鷺陣營傷害冠軍` },
      { condition: topAssociationPlayerReward.enabled && topAssociationPlayer, player: topAssociationPlayer, reward: topAssociationPlayerReward, label: `協會陣營傷害冠軍` },
      { condition: topWandererPlayerReward.enabled && topWandererPlayer, player: topWandererPlayer, reward: topWandererPlayerReward, label: `流浪者傷害冠軍` },
    ];

    for (const award of mvpAwards) {
      if (award.condition) {
        try {
          await db.runTransaction(async (transaction) => {
            const userRef = db.collection('users').doc(award.player!.userId);
            const dataNames = {
              itemName: itemNames.get(award.reward.itemId || '') || '',
              titleName: titleNames.get(award.reward.titleId || '') || ''
            };
            await awardSingleUser(transaction, userRef, award.reward, `作為${award.label}，在「${battleData.name}」中獲得獎勵。`, dataNames, db);
          });
          messages.push(`已為${award.label} ${award.player!.roleName} (傷害: ${award.player!.totalDamage}) 發放獎勵。`);
        } catch (e: any) {
          messages.push(`為${award.label} ${award.player!.roleName}發放獎勵時失敗: ${e.message}`);
          console.error(`Failed to award MVP reward to ${award.player!.userId}:`, e.message);
        }
      }
    }

    return { success: true, message: messages.join('\n') || '沒有設定任何獎勵，或無人符合條件。' };

  } catch (error: any) {
    console.error('Battle damage reward distribution failed:', error);
    return { success: false, error: error.message || '發放戰役傷害獎勵時發生未知錯誤。' };
  }
}
