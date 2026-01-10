
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { CraftRecipe } from '@/lib/types';

export async function getCraftRecipes(): Promise<{ recipes?: CraftRecipe[], error?: string }> {
  try {
    const db = getAdminDb();
    const q = db.collection('craftRecipes').where('isPublished', '==', true);
    const snapshot = await q.get();

    if (snapshot.empty) {
      return { recipes: [] };
    }

    const recipes = snapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    } as CraftRecipe));
    
    return { recipes };

  } catch (error: any) {
    console.error('Error fetching craft recipes with Admin SDK:', error);
    return { error: '無法獲取合成配方列表' };
  }
}
