
import { getAdminDb } from '@/lib/firebase-admin-config';
import { unstable_cache } from 'next/cache';
import type { Title } from '@/lib/types';

export const getCachedAutoTitles = unstable_cache(
  async (): Promise<Title[]> => {
    const db = getAdminDb();
    const snapshot = await db.collection('titles')
      .where('unlockCondition.enabled', '==', true)
      .get();
    
    if (snapshot.empty) {
      return [];
    }
    
    return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Title));
  },
  ['auto-unlock-titles-cache'],
  { 
    revalidate: 3600,
    tags: ['titles'] 
  } 
);
