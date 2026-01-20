
import { unstable_cache as cache } from 'next/cache';
import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Title } from '@/lib/types';

export const getAutoUnlockTitles = cache(
  async (): Promise<Title[]> => {
    console.log('Fetching auto-unlock titles from Firestore...');
    const db = getAdminDb();
    const snapshot = await db
      .collection('titles')
      .where('unlockCondition.enabled', '==', true)
      .get();
      
    if (snapshot.empty) {
      return [];
    }
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Title));
  },
  ['auto-unlock-titles'], // Cache key
  {
    revalidate: 3600, // 1 hour
    tags: ['titles'],
  }
);
