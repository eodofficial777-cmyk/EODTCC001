
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { User } from '@/lib/types';

// In-memory cache for roster data
let rosterCache: {
  data: {
    allUsers?: User[];
    rosterByFaction?: Record<string, User[]>;
  };
  timestamp: number;
} | null = null;


export async function getRosterData(): Promise<{
  allUsers?: User[];
  rosterByFaction?: Record<string, User[]>;
  error?: string;
}> {
  const now = Date.now();
  const oneHour = 60 * 60 * 1000;

  // Check if cache is valid (not null and less than 1 hour old)
  if (rosterCache && (now - rosterCache.timestamp < oneHour)) {
    return rosterCache.data;
  }
  
  try {
    const adminDb = getAdminDb();
    
    // 🚀 Optimization: Use .select() to fetch only the required fields.
    const usersQuery = adminDb.collection('users')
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
    const allUsers = approvedUsers.filter(user => user.isAdmin !== true);

    const FACTIONS_FOR_ROSTER = ['yelu', 'association', 'wanderer'];
    const rosterByFaction: Record<string, User[]> = {};
    FACTIONS_FOR_ROSTER.forEach(id => {
      rosterByFaction[id] = [];
    });

    allUsers.forEach((user) => {
      if (rosterByFaction[user.factionId]) {
        rosterByFaction[user.factionId].push(user);
      }
    });

    const newData = {
      allUsers,
      rosterByFaction,
    };
    
    // Update the cache
    rosterCache = {
      data: newData,
      timestamp: now,
    };

    return newData;
  } catch (error: any) {
    console.error('Error fetching roster data with Admin SDK:', error);
    return { error: `無法獲取名冊資料：${error.message}` };
  }
}
