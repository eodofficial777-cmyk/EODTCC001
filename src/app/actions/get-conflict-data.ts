'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Task, ConflictData, FactionConflictData } from '@/lib/types';
import { firestore } from 'firebase-admin';

export async function getConflictData(): Promise<{ data?: ConflictData, error?: string }> {
  try {
    const db = getAdminDb();

    // 1. Get the start date of the current season
    const seasonDocRef = db.collection('war-seasons').doc('current');
    const seasonDocSnap = await seasonDocRef.get();

    if (!seasonDocSnap.exists) {
        throw new Error("找不到當前賽季資料。請先從管理後台植入初始資料。");
    }
    const seasonData = seasonDocSnap.data();
    const startDate = seasonData?.startDate;

    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks')
        .where('status', '==', 'approved')
        .where('honorPointsAwarded', '>', 0);
    
    if (startDate) {
        tasksQuery = tasksQuery.where('submissionDate', '>=', startDate);
    }
    
    const tasksSnapshot = await tasksQuery.get();

    const yeluActivePlayerIds = new Set<string>();
    const associationActivePlayerIds = new Set<string>();

    // This is the core logic for counting active players.
    // We iterate through all approved tasks in the current season.
    tasksSnapshot.forEach(doc => {
        const task = doc.data() as Task;
        
        // As requested, only players whose faction is explicitly 'yelu' or 'association' are counted.
        // Wanderer players are ignored for this count.
        if (task.userFactionId === 'yelu') {
            yeluActivePlayerIds.add(task.userId);
        } else if (task.userFactionId === 'association') {
            associationActivePlayerIds.add(task.userId);
        }
    });

    const yeluPlayerCount = yeluActivePlayerIds.size;
    const associationPlayerCount = associationActivePlayerIds.size;
    
    // The total active players for weighting is the sum of only the two main factions.
    const totalActivePlayers = yeluPlayerCount + associationPlayerCount;

    const yeluRawScore = seasonData?.yelu?.rawScore || 0;
    const associationRawScore = seasonData?.association?.rawScore || 0;

    // Calculate weights and weighted scores based on the new formula
    const yeluWeight = totalActivePlayers > 0 && yeluPlayerCount > 0 ? totalActivePlayers / yeluPlayerCount : 1;
    const associationWeight = totalActivePlayers > 0 && associationPlayerCount > 0 ? totalActivePlayers / associationPlayerCount : 1;

    const yeluWeightedScore = yeluRawScore * yeluWeight;
    const associationWeightedScore = associationRawScore * associationWeight;
    
    const data: ConflictData = {
        yelu: {
            id: 'yelu',
            rawScore: yeluRawScore,
            activePlayers: yeluPlayerCount, // This is the count displayed on the page
            weight: yeluWeight,
            weightedScore: yeluWeightedScore
        },
        association: {
            id: 'association',
            rawScore: associationRawScore,
            activePlayers: associationPlayerCount, // This is the count displayed on the page
            weight: associationWeight,
            weightedScore: associationWeightedScore
        },
        totalActivePlayers: totalActivePlayers,
    }

    return { data };
  } catch (error: any) {
    console.error('Error fetching conflict data:', error);
    if (error.code === 9 && error.message.includes('index')) {
        const urlMatch = error.message.match(/(https?:\/\/[^\s]+)/);
        const indexCreationUrl = urlMatch ? urlMatch[0] : 'your Firebase Console';
        return {
          error: `查詢失敗：資料庫缺少複合索引。請前往 Firebase Console 建立索引：\n${indexCreationUrl}`,
        };
      }
    return { error: `無法獲取陣營對抗資料: ${error.message}` };
  }
}
