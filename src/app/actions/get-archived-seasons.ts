
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { ArchivedSeason, User } from '@/lib/types';
import { firestore } from 'firebase-admin';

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

export async function getArchivedSeasons(): Promise<{ seasons?: ArchivedSeason[]; error?: string }> {
  try {
    const db = getAdminDb();

    const archiveQuery = db.collection('war-seasons-archive').orderBy('archivedAt', 'desc');
    const snapshot = await archiveQuery.get();

    if (snapshot.empty) {
      return { seasons: [] };
    }

    const seasons = await Promise.all(snapshot.docs.map(async (doc: any) => {
      const data = doc.data() as Omit<ArchivedSeason, 'id' | 'mvp'>;
      
      const allActivePlayers = [...(data.yelu.activePlayers || []), ...(data.association.activePlayers || []), ...(data.yelu.contributingWanderers || []), ...(data.association.contributingWanderers || [])];
      
      const contributions: Record<string, number> = {};
      if (allActivePlayers.length > 0) {
        const tasksQuery = db.collection('tasks')
          .where('submissionDate', '>=', new Date(data.startDate))
          .where('submissionDate', '<=', new Date(data.archivedAt))
          .where('status', '==', 'approved')
          .where('userId', 'in', allActivePlayers);

        const tasksSnapshot = await tasksQuery.get();
        tasksSnapshot.forEach(taskDoc => {
          const task = taskDoc.data();
          contributions[task.userId] = (contributions[task.userId] || 0) + task.honorPointsAwarded;
        });
      }

      const yeluMvp = findMvp([...(data.yelu.activePlayers || []), ...(data.yelu.contributingWanderers || [])], contributions);
      const associationMvp = findMvp([...(data.association.activePlayers || []), ...(data.association.contributingWanderers || [])], contributions);

      return {
        ...data,
        id: doc.id,
        yelu: { ...data.yelu, mvp: yeluMvp },
        association: { ...data.association, mvp: associationMvp },
      } as ArchivedSeason;
    }));
    
    return { seasons };

  } catch (error: any) {
    console.error('Error fetching archived seasons with Admin SDK:', error);
    return { error: error.message || '無法獲取過往月度紀錄。' };
  }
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
