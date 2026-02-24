
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { User } from '@/lib/types';
import { unstable_cache as cache } from 'next/cache';

const _getRosterData = cache(
  async (): Promise<{
    allUsers?: User[];
    rosterByFaction?: Record<string, User[]>;
    error?: string;
  }> => {
    try {
      const adminDb = getAdminDb();

      // 🚀 Optimization: Use .select() to fetch only the required fields.
      const usersQuery = adminDb
        .collection('users')
        .where('approved', '==', true)
        .orderBy('honorPoints', 'desc')
        .select(
          'characterId',
          'roleName',
          'avatarUrl',
          'characterSheetUrl',
          'plurkInfo',
          'factionId',
          'raceId',
          'honorPoints',
          'titles',
          'isAdmin'
        );

      const usersSnapshot = await usersQuery.get();

      const approvedUsers = usersSnapshot.docs.map((doc: any) => {
        const data = doc.data();
        return {
          ...data,
          id: doc.id,
          // The following fields might be undefined due to projection, so we provide defaults
          registrationDate:
            data.registrationDate?.toDate().toISOString() ||
            new Date().toISOString(),
          items: data.items || [],
          tasks: data.tasks || [],
          attributes: data.attributes || {},
          currency: data.currency || 0,
        } as User;
      });

      // Filter out admins in the code instead of in the query
      const allUsers = approvedUsers.filter((user) => user.isAdmin !== true);

      const FACTIONS_FOR_ROSTER = ['yelu', 'association', 'wanderer'];
      const rosterByFaction: Record<string, User[]> = {};
      FACTIONS_FOR_ROSTER.forEach((id) => {
        rosterByFaction[id] = [];
      });

      allUsers.forEach((user) => {
        if (rosterByFaction[user.factionId]) {
          rosterByFaction[user.factionId].push(user);
        }
      });

      return {
        allUsers,
        rosterByFaction,
      };
    } catch (error: any) {
      console.error('Error fetching roster data with Admin SDK:', error);
      return { error: `無法獲取名冊資料：${error.message}` };
    }
  },
  ['roster-data'],
  { revalidate: 3600, tags: ['roster-data'] }
);

export async function getRosterData() {
    return _getRosterData();
}
