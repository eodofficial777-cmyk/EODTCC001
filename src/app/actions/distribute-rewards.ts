
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { User, Item, Title, CombatEncounter } from '@/lib/types';
import { FieldValue } from 'firebase-admin/firestore';

export interface RewardPayload {
  honorPoints?: number;
  currency?: number;
  itemId?: string;
  titleId?: string;
  logMessage: string;
}

export interface FilterCriteria {
  factionId?: string;
  raceId?: string;
  honorPoints_val?: number;
  currency_val?: number;
  taskCount_val?: number;
  participatedBattleCount_val?: number;
  hpZeroCount_val?: number;
  itemUse_id?: string;
  itemUse_val?: number;
}

export interface DistributionPayload {
    targetUserIds?: string[];
    filters?: FilterCriteria;
    rewards: RewardPayload;
    isBattleEnd?: boolean;
    battleData?: CombatEncounter;
}

function applyFilters(user: User, filters: FilterCriteria): boolean {
    if (!filters) return true;
    if (user.isAdmin) return false;

    // Faction filter
    if (filters.factionId && user.factionId !== filters.factionId) return false;

    // Race filter
    if (filters.raceId && user.raceId !== filters.raceId) return false;

    // Honor Points filter
    if (typeof filters.honorPoints_val === 'number' && user.honorPoints < filters.honorPoints_val) return false;

    // Total Currency Earned filter
    if (typeof filters.currency_val === 'number' && (user.totalCurrencyEarned || 0) < filters.currency_val) return false;
    
    // Task Count filter
    if (typeof filters.taskCount_val === 'number' && (user.tasks || []).length < filters.taskCount_val) return false;

    // Battle Participation filter
    if (typeof filters.participatedBattleCount_val === 'number' && (user.participatedBattleIds || []).length < filters.participatedBattleCount_val) return false;

    // HP Zero Count filter
    if (typeof filters.hpZeroCount_val === 'number' && (user.hpZeroCount || 0) < filters.hpZeroCount_val) return false;

    // Item Use filter
    if (filters.itemUse_id && typeof filters.itemUse_val === 'number') {
        const userItemUseCount = user.itemUseCount?.[filters.itemUse_id] || 0;
        if (userItemUseCount < filters.itemUse_val) return false;
    }

    return true; // User passes all filters
}


export async function distributeRewards(payload: DistributionPayload): Promise<{
    success: boolean;
    error?: string;
    processedCount?: number;
    processedUsers?: { id: string; roleName: string }[]
}> {
  try {
    const { targetUserIds, filters, rewards } = payload;
    const db = getAdminDb();
    let finalUsersData: { id: string; roleName: string }[] = [];

    // --- Data Fetching Logic ---
    if (targetUserIds && targetUserIds.length > 0) {
        const userDocs = await Promise.all(targetUserIds.map(id => db.collection('users').doc(id).get()));
        finalUsersData = userDocs
            .filter(snap => snap.exists)
            .map(snap => ({ id: snap.id, roleName: snap.data()!.roleName }));

    } else if (filters) {
        let usersQuery: FirebaseFirestore.Query = db.collection('users').where('approved', '==', true);
        
        const usersSnapshot = await usersQuery.get();
        const allUsers = usersSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as User));
        finalUsersData = allUsers
            .filter(user => applyFilters(user, filters))
            .map(user => ({ id: user.id, roleName: user.roleName }));
    }
    
    // --- Preview Logic ---
    if (rewards.logMessage === 'Preview') {
        return {
            success: true,
            processedCount: finalUsersData.length,
            processedUsers: finalUsersData,
        };
    }

    // --- Actual Distribution Logic ---
    const finalUserIds = finalUsersData.map(u => u.id);
       
    if (finalUserIds.length === 0) {
      return { success: true, processedCount: 0, processedUsers: [] };
    }
    
    let itemName = '';
    if (rewards.itemId) {
      const itemSnap = await db.collection('items').doc(rewards.itemId).get();
      if (itemSnap.exists) itemName = (itemSnap.data() as Item).name;
    }
    let titleName = '';
    if (rewards.titleId) {
        const titleSnap = await db.collection('titles').doc(rewards.titleId).get();
        if (titleSnap.exists) titleName = (titleSnap.data() as Title).name;
    }

    let processedCount = 0;
    const seasonRef = db.collection('war-seasons').doc('current');
    
    for (const userId of finalUserIds) {
        try {
            await db.runTransaction(async (transaction) => {
                const userRef = db.collection('users').doc(userId);
                const userSnap = await transaction.get(userRef);
                if (!userSnap.exists) return;

                const user = userSnap.data() as User;
                const updates: { [key: string]: any } = {};
                let changeLog = [];

                if (rewards.honorPoints) {
                    updates.honorPoints = FieldValue.increment(rewards.honorPoints);
                    changeLog.push(`+${rewards.honorPoints} 榮譽點`);
                    
                    // Update faction score if user is not a wanderer
                    if (user.factionId === 'yelu' || user.factionId === 'association') {
                        const seasonUpdate: { [key: string]: any } = {
                            [`${user.factionId}.rawScore`]: FieldValue.increment(rewards.honorPoints),
                            [`${user.factionId}.activePlayers`]: FieldValue.arrayUnion(userId)
                        };
                        transaction.update(seasonRef, seasonUpdate);
                    }
                }
                if (rewards.currency) {
                    updates.currency = FieldValue.increment(rewards.currency);
                    updates.totalCurrencyEarned = FieldValue.increment(rewards.currency);
                    changeLog.push(`+${rewards.currency} 貨幣`);
                }

                if (rewards.itemId) {
                    updates.items = FieldValue.arrayUnion(rewards.itemId);
                    changeLog.push(`獲得道具「${itemName || rewards.itemId}」`);
                }

                if (rewards.titleId) {
                    const currentTitles = user.titles || [];
                    if (!currentTitles.includes(rewards.titleId)) {
                         updates.titles = FieldValue.arrayUnion(rewards.titleId);
                         changeLog.push(`獲得稱號「${titleName || rewards.titleId}」`);
                    }
                }
                
                if (Object.keys(updates).length > 0) {
                    transaction.update(userRef, updates);
                }
                
                const activityLogRef = db.collection(`users/${userId}/activityLogs`).doc();
                transaction.set(activityLogRef, {
                    id: activityLogRef.id,
                    userId: userId,
                    timestamp: FieldValue.serverTimestamp(),
                    description: rewards.logMessage,
                    change: changeLog.join(', ') || '系統發放'
                });
            });
            processedCount++;
        } catch (e) {
            console.error(`Failed to process reward for user ${userId}:`, e);
        }
    }
    
    return { success: true, processedCount };
  } catch (error: any) {
    console.error('Reward distribution failed with Admin SDK:', error);
    return { success: false, error: error.message || '發放獎勵時發生未知錯誤。' };
  }
}
