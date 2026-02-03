'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { unstable_cache as cache } from 'next/cache';

interface FactionConflictData {
    id: string;
    rawScore: number;
    activePlayers: number;
    weight: number;
    weightedScore: number;
}

export interface ConflictData {
    yelu: FactionConflictData;
    association: FactionConflictData;
    totalActivePlayers: number;
}

// The core logic is wrapped in a function that will be cached.
const _getConflictData = cache(
  async (): Promise<{ data?: ConflictData, error?: string }> => {
    try {
      const db = getAdminDb();
      const seasonDocRef = db.collection('war-seasons').doc('current');
      const seasonDocSnap = await seasonDocRef.get();

      if (!seasonDocSnap.exists) {
          throw new Error("找不到當前賽季資料。請先從管理後台植入初始資料。");
      }

      const seasonData = seasonDocSnap.data()!;

      const yeluPlayerCount = seasonData.yelu.activePlayers.length;
      const associationPlayerCount = seasonData.association.activePlayers.length;
      const totalActivePlayers = yeluPlayerCount + associationPlayerCount;

      const yeluRawScore = seasonData.yelu.rawScore || 0;
      const associationRawScore = seasonData.association.rawScore || 0;

      // Calculate weights and weighted scores based on the new formula
      const yeluWeight = totalActivePlayers > 0 && yeluPlayerCount > 0 ? totalActivePlayers / yeluPlayerCount : 1;
      const associationWeight = totalActivePlayers > 0 && associationPlayerCount > 0 ? totalActivePlayers / associationPlayerCount : 1;

      const yeluWeightedScore = yeluRawScore * yeluWeight;
      const associationWeightedScore = associationRawScore * associationWeight;
      
      const data: ConflictData = {
          yelu: {
              id: 'yelu',
              rawScore: yeluRawScore,
              activePlayers: yeluPlayerCount,
              weight: yeluWeight,
              weightedScore: yeluWeightedScore
          },
          association: {
              id: 'association',
              rawScore: associationRawScore,
              activePlayers: associationPlayerCount,
              weight: associationWeight,
              weightedScore: associationWeightedScore
          },
          totalActivePlayers: totalActivePlayers,
      }

      return { data };
    } catch (error: any) {
      console.error('Error fetching conflict data:', error);
      return { error: `無法獲取陣營對抗資料: ${error.message}` };
    }
  },
  ['conflict-data-cache'], // Unique cache key
  {
    revalidate: 60, // Revalidate every 60 seconds
    tags: ['conflict-data'], // Tag for on-demand revalidation
  }
);


export async function getConflictData(): Promise<{ data?: ConflictData, error?: string }> {
  return _getConflictData();
}
