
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

interface GetDataOptions {
    factionId?: string;
    raceId?: string;
}

export async function getGameData(options: GetDataOptions = {}): Promise<{ data?: GameData; error?: string }> {
  const { factionId, raceId } = options;

  try {
    const adminDb = getAdminDb();
    
    let skillsQuery: FirebaseFirestore.Query = adminDb.collection('skills');
    
    // Build a more flexible query for skills based on provided options
    if (factionId && raceId) {
      // This is a very specific query, likely for a player's direct skill list
       skillsQuery = skillsQuery.where('factionId', '==', factionId).where('raceId', '==', raceId);
    } else if (factionId) {
      // Could be for faction-wide skills
       skillsQuery = skillsQuery.where('factionId', '==', factionId);
    } else if (raceId) {
      // Could be for race-wide skills
      skillsQuery = skillsQuery.where('raceId', '==', raceId);
    }
    
    // Always fetch other data as they are global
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
}
