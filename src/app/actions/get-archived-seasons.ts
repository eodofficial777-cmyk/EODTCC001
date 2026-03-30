
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { ArchivedSeason, User, Task } from '@/lib/types';
import { firestore } from 'firebase-admin';
import type { Timestamp } from 'firebase-admin/firestore';
import { unstable_cache as cache } from 'next/cache';


function findMvp(players: string[], contributions: Record<string, number>): string | undefined {
  if (players.length === 0) return undefined;
  
  let mvpId: string | undefined = undefined;
  let maxHonor = -1;

  for (const userId of players) {
    const userHonor = contributions[userId] || 0;
    if (userHonor > maxHonor) {
      maxHonor = userHonor;
      mvpId = userId;
    }
  }
  return mvpId;
}

const _getArchivedSeasons = cache(
  async (): Promise<{ seasons?: ArchivedSeason[]; error?: string }> => {
    try {
      const db = getAdminDb();

      const archiveQuery = db.collection('war-seasons-archive').orderBy('archivedAt', 'desc');
      const snapshot = await archiveQuery.get();

      if (snapshot.empty) {
        return { seasons: [] };
      }

      const seasons = await Promise.all(snapshot.docs.map(async (doc: any) => {
        const data = doc.data() as Omit<ArchivedSeason, 'id' | 'yelu' | 'association'> & {
            yelu: Omit<ArchivedSeason['yelu'], 'mvp'>;
            association: Omit<ArchivedSeason['association'], 'mvp'>;
            archivedAt: Timestamp;
            startDate: Timestamp;
        };
        
        const allActivePlayers = [...(data.yelu.activePlayers || []), ...(data.association.activePlayers || []), ...(data.yelu.contributingWanderers || []), ...(data.association.contributingWanderers || [])];
        
        const contributions: Record<string, number> = {};
        if (allActivePlayers.length > 0) {
          const startDate = data.startDate?.toDate() || new Date(0);
          const endDate = data.archivedAt?.toDate() || new Date();
      
          // Firestore 'in' 最多 30 個值，需要分批查詢
          const uniquePlayers = [...new Set(allActivePlayers)];
          for (let i = 0; i < uniquePlayers.length; i += 30) {
              const chunk = uniquePlayers.slice(i, i + 30);
              const tasksQuery = db.collection('tasks')
                  .where('submissionDate', '>=', startDate)
                  .where('submissionDate', '<=', endDate)
                  .where('status', '==', 'approved')
                  .where('userId', 'in', chunk);
      
              const tasksSnapshot = await tasksQuery.get();
              tasksSnapshot.forEach(taskDoc => {
                  const task = taskDoc.data() as Task;
                  contributions[task.userId] = (contributions[task.userId] || 0) + task.honorPointsAwarded;
              });
          }
      }

        const yeluMvp = findMvp([...(data.yelu.activePlayers || []), ...(data.yelu.contributingWanderers || [])], contributions);
        const associationMvp = findMvp([...(data.association.activePlayers || []), ...(data.association.contributingWanderers || [])], contributions);

        return {
          ...data,
          id: doc.id,
          // Convert Timestamps to ISO strings for client-side serialization
          startDate: data.startDate?.toDate().toISOString() || new Date().toISOString(),
          archivedAt: data.archivedAt?.toDate().toISOString() || new Date().toISOString(),
          yelu: { ...data.yelu, mvp: yeluMvp },
          association: { ...data.association, mvp: associationMvp },
        } as ArchivedSeason;
      }));
      
      return { seasons };

    } catch (error: any) {
      console.error('Error fetching archived seasons with Admin SDK:', error);
      return { error: error.message || '無法獲取過往月度紀錄。' };
    }
  },
  ['archived-seasons-data'],
  { revalidate: 3600, tags: ['archived-seasons'] }
);

export async function getArchivedSeasons() {
  return _getArchivedSeasons();
}

export async function getSeasonMvpDetails(playerIds: string[]): Promise<{ players: Record<string, string>; error?: string }> {
    if (!playerIds || playerIds.length === 0) {
        return { players: {} };
    }
    
    try {
        const db = getAdminDb();
        
        const uniquePlayerIds = [...new Set(playerIds)];

        const playerDocs = await db.collection('users').where(firestore.FieldPath.documentId(), 'in', uniquePlayerIds).get();

        const players: Record<string, string> = {};
        playerDocs.forEach((docSnap: any) => {
            if (docSnap.exists) {
                const user = docSnap.data() as User;
                players[docSnap.id] = user.roleName;
            }
        });
        
        return { players };
    } catch (error: any) {
        console.error('Error fetching MVP details with Admin SDK:', error);
        return { players: {}, error: error.message || '無法獲取 MVP 玩家資料。' };
    }
}
