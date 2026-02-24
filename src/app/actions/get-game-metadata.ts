

'use server';
/**
 * @deprecated Use getGameData from 'app/actions/get-game-data' instead to ensure unified caching.
 */
import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Item, Title } from '@/lib/types';

interface GameMetadata {
  items: Item[];
  titles: Title[];
}

// In-memory cache for game metadata
let metadataCache: {
  data: GameMetadata;
  timestamp: number;
} | null = null;

const CACHE_DURATION_MINUTES = 5;

export async function getGameMetadata(): Promise<{ data?: GameMetadata; error?: string }> {
  const now = Date.now();
  const cacheDurationMs = CACHE_DURATION_MINUTES * 60 * 1000;

  // Check if cache is valid
  if (metadataCache && (now - metadataCache.timestamp < cacheDurationMs)) {
    return { data: metadataCache.data };
  }

  try {
    const adminDb = getAdminDb();
    
    const [itemsSnapshot, titlesSnapshot] = await Promise.all([
      adminDb.collection('items').get(),
      adminDb.collection('titles').get()
    ]);

    const items = itemsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Item));
    const titles = titlesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Title));
    
    const newCacheData = { items, titles };

    // Update the cache
    metadataCache = {
      data: newCacheData,
      timestamp: now,
    };

    return { data: newCacheData };

  } catch (error: any) {
    console.error('Error fetching game metadata with Admin SDK:', error);
    return { error: `無法獲取遊戲設定資料：${error.message}` };
  }
}
