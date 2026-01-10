
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { Timestamp } from 'firebase-admin/firestore';

export async function resetSeason(): Promise<{ success: boolean; error?: string }> {
  try {
    const db = getAdminDb();
    const currentSeasonRef = db.collection('war-seasons').doc('current');

    await db.runTransaction(async (transaction) => {
      // 1. Read the current season data
      const currentSeasonSnap = await transaction.get(currentSeasonRef);
      if (!currentSeasonSnap.exists) {
        throw new Error('找不到當前賽季資料，無法執行重置。');
      }
      const currentSeasonData = currentSeasonSnap.data()!;

      // 2. Fetch total approved user counts for each faction
      const yeluUsersQuery = db.collection('users').where('approved', '==', true).where('factionId', '==', 'yelu');
      const associationUsersQuery = db.collection('users').where('approved', '==', true).where('factionId', '==', 'association');
      
      const [yeluUsersSnap, associationUsersSnap] = await Promise.all([
        yeluUsersQuery.get(),
        associationUsersQuery.get()
      ]);

      const yeluPlayerCount = yeluUsersSnap.size;
      const associationPlayerCount = associationUsersSnap.size;
      const totalActivePlayers = yeluPlayerCount + associationPlayerCount;

      // 3. Calculate final weighted scores
      const yeluRawScore = currentSeasonData.yelu.rawScore || 0;
      const associationRawScore = currentSeasonData.association.rawScore || 0;

      const yeluWeight = totalActivePlayers > 0 && yeluPlayerCount > 0 ? totalActivePlayers / yeluPlayerCount : 1;
      const associationWeight = totalActivePlayers > 0 && associationPlayerCount > 0 ? totalActivePlayers / associationPlayerCount : 1;
      
      const finalYeluWeightedScore = Math.round(yeluRawScore * yeluWeight);
      const finalAssociationWeightedScore = Math.round(associationRawScore * associationWeight);

      // 4. Create a comprehensive archive document
      const archiveId = `season-end-${new Date().toISOString().split('T')[0]}`;
      const archiveRef = db.collection('war-seasons-archive').doc(archiveId);
      
      const archiveData = {
        ...currentSeasonData,
        yelu: {
          ...currentSeasonData.yelu,
          rawScore: yeluRawScore, // Explicitly save raw score
          weightedScore: finalYeluWeightedScore, // Save final calculated weighted score
        },
        association: {
          ...currentSeasonData.association,
          rawScore: associationRawScore, // Explicitly save raw score
          weightedScore: finalAssociationWeightedScore, // Save final calculated weighted score
        },
        meta: {
          playerCounts: {
            yelu: yeluPlayerCount,
            association: associationPlayerCount,
          },
          weights: {
            yelu: yeluWeight,
            association: associationWeight,
          }
        },
        archivedAt: Timestamp.now(),
        seasonId: 'current', // To know which season this was
      };
      
      transaction.set(archiveRef, archiveData);

      // 5. Reset the current season document for the new season
      const newSeasonData = {
        id: 'current',
        startDate: Timestamp.now(),
        yelu: {
          rawScore: 0,
          activePlayers: [],
        },
        association: {
          rawScore: 0,
          activePlayers: [],
        },
      };
      transaction.set(currentSeasonRef, newSeasonData);
    });

    return { success: true };
  } catch (error: any) {
    console.error('Failed to reset season with Admin SDK:', error);
    return { success: false, error: error.message || '重置賽季失敗。' };
  }
}
