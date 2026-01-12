

'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { User, Item, Title } from '@/lib/types';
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
}

// In-memory filter for criteria that couldn't be pushed to the DB query
function applyInMemoryFilters(user: User, filters: FilterCriteria): boolean {
    if (!filters) return true;

    // These filters were likely NOT part of the main query, so we check them here.
    if (typeof filters.currency_val === 'number' && (user.totalCurrencyEarned || 0) < filters.currency_val) return false;
    if (typeof filters.taskCount_val === 'number' && (user.tasks || []).length < filters.taskCount_val) return false;
    if (typeof filters.participatedBattleCount_val === 'number' && (user.participatedBattleIds || []).length < filters.participatedBattleCount_val) return false;
    if (typeof filters.hpZeroCount_val === 'number' && (user.hpZeroCount || 0) < filters.hpZeroCount_val) return false;

    if (filters.itemUse_id && typeof filters.itemUse_val === 'number') {
        const userItemUseCount = user.itemUseCount?.[filters.itemUse_id] || 0;
        if (userItemUseCount < filters.itemUse_val) return false;
    }

    return true; // User passes all in-memory filters
}

// Function to chunk an array into smaller arrays
function chunkArray<T>(array: T[], size: number): T[][] {
    const chunkedArr: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
        chunkedArr.push(array.slice(i, i + size));
    }
    return chunkedArr;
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
        // Mode 1: Distribute to a specific list of users
        const userDocs = await Promise.all(targetUserIds.map(id => db.collection('users').doc(id).get()));
        finalUsersData = userDocs
            .filter(snap => snap.exists && snap.data()?.approved === true)
            .map(snap => ({ id: snap.id, roleName: snap.data()!.roleName }));

    } else if (filters) {
        // Mode 2: Build a dynamic query based on filters
        let usersQuery: FirebaseFirestore.Query = db.collection('users').where('approved', '==', true);
        
        // Apply equality filters first
        if (filters.factionId) {
            usersQuery = usersQuery.where('factionId', '==', filters.factionId);
        }
        if (filters.raceId) {
            usersQuery = usersQuery.where('raceId', '==', filters.raceId);
        }
        
        // Apply ONE inequality filter. Prioritize the most selective one.
        if (typeof filters.honorPoints_val === 'number') {
            usersQuery = usersQuery.where('honorPoints', '>=', filters.honorPoints_val);
        } // Note: Add more 'else if' here if you want to prioritize other inequality filters
        
        try {
            const usersSnapshot = await usersQuery.get();
            const dbFilteredUsers = usersSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as User));
            
            // Apply remaining filters in memory
            finalUsersData = dbFilteredUsers
                .filter(user => applyInMemoryFilters(user, filters) && !user.isAdmin)
                .map(user => ({ id: user.id, roleName: user.roleName }));

        } catch (queryError: any) {
            // Catch missing index errors and provide a helpful message
            if (queryError.code === 'failed-precondition' && queryError.message.includes('index')) {
                const urlMatch = queryError.message.match(/(https?:\/\/[^\s]+)/);
                const indexCreationUrl = urlMatch ? urlMatch[0] : 'your Firebase Console';
                return {
                    success: false,
                    error: `查詢失敗：資料庫缺少複合索引。請點擊以下連結前往 Firebase Console 建立索引：\n${indexCreationUrl}`
                };
            }
            throw queryError; // Re-throw other errors
        }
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
      return { success: true, processedCount: 0, message: "沒有符合條件的玩家可供發放。" };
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

    const seasonRef = db.collection('war-seasons').doc('current');
    
    // Chunk user IDs into batches of 500 (Firestore limit)
    const userIdChunks = chunkArray(finalUserIds, 500);
    let totalProcessedCount = 0;

    for (const chunk of userIdChunks) {
        const batch = db.batch();

        // We still need to read user docs to update faction scores correctly
        const userDocsInChunk = await Promise.all(chunk.map(id => db.collection('users').doc(id).get()));

        for (const userDoc of userDocsInChunk) {
            if (!userDoc.exists) continue;
            
            const userRef = userDoc.ref;
            const user = userDoc.data() as User;
            const updates: { [key: string]: any } = {};
            let changeLog: string[] = [];

            if (rewards.honorPoints) {
                updates.honorPoints = FieldValue.increment(rewards.honorPoints);
                changeLog.push(`+${rewards.honorPoints} 榮譽點`);
                
                if (user.factionId === 'yelu' || user.factionId === 'association') {
                    batch.update(seasonRef, {
                        [`${user.factionId}.rawScore`]: FieldValue.increment(rewards.honorPoints),
                        [`${user.factionId}.activePlayers`]: FieldValue.arrayUnion(user.id)
                    });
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
                batch.update(userRef, updates);
            }
            
            const activityLogRef = db.collection(`users/${user.id}/activityLogs`).doc();
            batch.set(activityLogRef, {
                id: activityLogRef.id,
                userId: user.id,
                timestamp: FieldValue.serverTimestamp(),
                description: rewards.logMessage,
                change: changeLog.join(', ') || '系統發放'
            });
        }
        
        await batch.commit();
        totalProcessedCount += chunk.length;
    }
    
    return { success: true, processedCount: totalProcessedCount };
  } catch (error: any) {
    console.error('Reward distribution failed with Admin SDK:', error);
    return { success: false, error: error.message || '發放獎勵時發生未知錯誤。' };
  }
}

    