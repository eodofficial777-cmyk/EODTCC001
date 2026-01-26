
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { Item, Title, TaskType, CraftRecipe, Skill } from '@/lib/types';
import { unstable_cache as cache } from 'next/cache';

interface GameData {
  items: Item[];
  titles: Title[];
  taskTypes: TaskType[];
  craftRecipes: CraftRecipe[];
  skills: Skill[];
}

interface GetDataOptions {
    factionId?: string;
    raceId?: string;
}

export const getGameData = cache(
  async (options: GetDataOptions = {}): Promise<{ data?: GameData; error?: string }> => {
    const { factionId, raceId } = options;

    try {
      const adminDb = getAdminDb();
      
      let skillsQuery: FirebaseFirestore.Query = adminDb.collection('skills');
      
      if (factionId && raceId) {
        skillsQuery = skillsQuery.where('factionId', '==', factionId).where('raceId', '==', raceId);
      } else if (factionId) {
        skillsQuery = skillsQuery.where('factionId', '==', factionId);
      } else if (raceId) {
        skillsQuery = skillsQuery.where('raceId', '==', raceId);
      }
      
      const [itemsSnapshot, titlesSnapshot, taskTypesSnapshot, craftRecipesSnapshot, skillsSnapshot] = await Promise.all([
        adminDb.collection('items').get(),
        adminDb.collection('titles').get(),
        adminDb.collection('taskTypes').get(),
        adminDb.collection('craftRecipes').get(),
        skillsQuery.get(),
      ]);

      const items = itemsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Item));
      const titles = titlesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Title));
      const taskTypes = taskTypesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as TaskType));
      const craftRecipes = craftRecipesSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as CraftRecipe));
      const skills = skillsSnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Skill));
      
      const gameData = { items, titles, taskTypes, craftRecipes, skills };

      return { data: gameData };

    } catch (error: any) {
      console.error('Error fetching game data with Admin SDK:', error);
      return { error: `無法獲取遊戲設定資料：${error.message}` };
    }
  },
  ['game-metadata-full'],
  {
    revalidate: 3600, // Revalidate every hour
    tags: ['game-metadata'] // Add tag for on-demand revalidation
  }
);
