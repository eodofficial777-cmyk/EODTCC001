
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Item, Title, TaskType, CraftRecipe, Skill } from '@/lib/types';

interface GameData {
  items: Item[];
  titles: Title[];
  taskTypes: TaskType[];
  craftRecipes: CraftRecipe[];
  skills: Skill[];
}

// In-memory cache for game data
let dataCache: {
  data: GameData;
  timestamp: number;
} | null = null;

const CACHE_DURATION_MINUTES = 5;

export async function getGameData(): Promise<{ data?: GameData; error?: string }> {
  const now = Date.now();
  const cacheDurationMs = CACHE_DURATION_MINUTES * 60 * 1000;

  // Check if cache is valid
  if (dataCache && (now - dataCache.timestamp < cacheDurationMs)) {
    return { data: dataCache.data };
  }

  try {
    const adminDb = getAdminDb();
    
    const [itemsSnapshot, titlesSnapshot, taskTypesSnapshot, craftRecipesSnapshot, skillsSnapshot] = await Promise.all([
      adminDb.collection('items').get(),
      adminDb.collection('titles').get(),
      adminDb.collection('taskTypes').get(),
      adminDb.collection('craftRecipes').get(),
      adminDb.collection('skills').get(),
    ]);

    const items = itemsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Item));
    const titles = titlesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Title));
    const taskTypes = taskTypesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as TaskType));
    const craftRecipes = craftRecipesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CraftRecipe));
    const skills = skillsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Skill));
    
    const newCacheData = { items, titles, taskTypes, craftRecipes, skills };

    // Update the cache
    dataCache = {
      data: newCacheData,
      timestamp: now,
    };

    return { data: newCacheData };

  } catch (error: any) {
    console.error('Error fetching game data with Admin SDK:', error);
    return { error: `無法獲取遊戲設定資料：${error.message}` };
  }
}
