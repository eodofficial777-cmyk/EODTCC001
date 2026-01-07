
'use server';

import { initAdmin } from '@/lib/firebase-admin-config';
import type { ArchivedSeason, Task, User } from '@/lib/types';

const admin = require('firebase-admin');

export async function getArchivedSeasons(): Promise<{ seasons?: ArchivedSeason[]; error?: string }> {
  try {
    initAdmin();
    const db = admin.firestore();

    const archiveQuery = db.collection('war-seasons-archive').orderBy('archivedAt', 'desc');
    const snapshot = await archiveQuery.get();

    if (snapshot.empty) {
      return { seasons: [] };
    }

    const seasons = await Promise.all(snapshot.docs.map(async (doc: any) => {
      const data = doc.data();
      const seasonStartDate = data.startDate ? data.startDate.toDate() : new Date(0);
      const seasonEndDate = data.archivedAt.toDate();

      // Get all tasks within the season's timeframe
      const tasksQuery = db.collection('tasks')
        .where('submissionDate', '>=', seasonStartDate)
        .where('submissionDate', '<=', seasonEndDate)
        .where('status', '==', 'approved');
      
      const tasksSnapshot = await tasksQuery.get();
      const seasonTasks = tasksSnapshot.docs.map((d: any) => d.data() as Task);

      // Calculate contribution per user
      const contributions: { [userId: string]: { honor: number, factionId: string } } = {};
      for (const task of seasonTasks) {
          if (!contributions[task.userId]) {
              contributions[task.userId] = { honor: 0, factionId: task.userFactionId };
          }
          contributions[task.userId].honor += task.honorPointsAwarded;
      }
      
      // Find MVP for each faction
      let yeluMvp: { id: string, honor: number } | null = null;
      let associationMvp: { id: string, honor: number } | null = null;

      for (const userId in contributions) {
          const { honor, factionId } = contributions[userId];
          if (factionId === 'yelu') {
              if (!yeluMvp || honor > yeluMvp.honor) {
                  yeluMvp = { id: userId, honor };
              }
          } else if (factionId === 'association') {
              if (!associationMvp || honor > associationMvp.honor) {
                  associationMvp = { id: userId, honor };
              }
          }
      }

      return {
        ...data,
        id: doc.id,
        archivedAt: seasonEndDate.toISOString(),
        startDate: seasonStartDate.toISOString(),
        yelu: { ...data.yelu, mvp: yeluMvp?.id },
        association: { ...data.association, mvp: associationMvp?.id },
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
        initAdmin();
        const db = admin.firestore();
        
        // Firestore 'in' query can take up to 30 items
        const playerDocs = await db.collection('users').where(admin.firestore.FieldPath.documentId(), 'in', playerIds).get();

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
