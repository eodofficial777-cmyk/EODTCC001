'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { User, Task, TaskType, CraftRecipe, Skill, Title, Item, CombatEncounter } from '@/lib/types';
import { DocumentSnapshot } from 'firebase-admin/firestore';
import { unstable_cache as cache } from 'next/cache';

async function getDocById(collection: string, id: string): Promise<DocumentSnapshot> {
    const db = getAdminDb();
    return await db.collection(collection).doc(id).get();
}

// Action for paginated users
export async function getUsersPaginated({ limit = 20, lastVisibleId, searchTerm }: { limit?: number; lastVisibleId?: string | null; searchTerm?: string }) {
    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection('users');

    // Note: Simple search on a single field. For complex search, an external service like Algolia is better.
    if (searchTerm) {
        query = query.orderBy('roleName').startAt(searchTerm).endAt(searchTerm + '\uf8ff');
    } else {
        query = query.orderBy('registrationDate', 'desc');
    }

    if (lastVisibleId) {
        const lastVisibleDoc = await getDocById('users', lastVisibleId);
        if (lastVisibleDoc.exists) {
            query = query.startAfter(lastVisibleDoc);
        }
    }

    query = query.limit(limit);
    const snapshot = await query.get();

    const users = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
            ...data,
            id: doc.id,
            registrationDate: data.registrationDate?.toDate ? data.registrationDate.toDate().toISOString() : new Date().toISOString(),
            lastBattleActionTime: data.lastBattleActionTime?.toDate ? data.lastBattleActionTime.toDate().toISOString() : null,
        } as User
    });

    const lastDocId = snapshot.docs.length === limit ? snapshot.docs[snapshot.docs.length - 1]?.id || null : null;

    return { users, lastDocId };
}


// Action for paginated pending tasks
export async function getPendingTasksPaginated({ limit = 10, lastVisibleId }: { limit?: number; lastVisibleId?: string | null; }) {
    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection('tasks')
        .where('status', '==', 'pending')
        .orderBy('submissionDate', 'asc');
    
    if (lastVisibleId) {
        const lastVisibleDoc = await getDocById('tasks', lastVisibleId);
        if (lastVisibleDoc.exists) {
            query = query.startAfter(lastVisibleDoc);
        }
    }

    query = query.limit(limit);
    const snapshot = await query.get();

    const tasks = snapshot.docs.map(doc => ({
        ...doc.data(),
        id: doc.id,
        submissionDate: doc.data().submissionDate?.toDate ? doc.data().submissionDate.toDate().toISOString() : new Date().toISOString(),
    } as Task));

    const lastDocId = snapshot.docs.length === limit ? snapshot.docs[snapshot.docs.length - 1]?.id || null : null;

    return { tasks, lastDocId };
}

// Action for paginated combat encounters
export async function getCombatEncountersPaginated({ limit = 10, lastVisibleId }: { limit?: number; lastVisibleId?: string | null; }) {
    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection('combatEncounters')
        .orderBy('startTime', 'desc');
    
    if (lastVisibleId) {
        const lastVisibleDoc = await getDocById('combatEncounters', lastVisibleId);
        if (lastVisibleDoc.exists) {
            query = query.startAfter(lastVisibleDoc);
        }
    }

    query = query.limit(limit);
    const snapshot = await query.get();
    
    const encounters = snapshot.docs.map(doc => {
       const data = doc.data();
       return {
         ...data,
         id: doc.id,
         startTime: data.startTime?.toDate ? data.startTime.toDate().toISOString() : null,
         preparationEndTime: data.preparationEndTime?.toDate ? data.preparationEndTime.toDate().toISOString() : null,
         endTime: data.endTime?.toDate ? data.endTime.toDate().toISOString() : null,
       } as CombatEncounter;
    });

    const lastDocId = snapshot.docs.length === limit ? snapshot.docs[snapshot.docs.length - 1]?.id || null : null;

    return { encounters, lastDocId };
}


// Action for static data, now wrapped in Next.js cache
export const getAdminStaticData = cache(
    async (): Promise<{
        taskTypes?: TaskType[];
        items?: Item[];
        titles?: Title[];
        craftRecipes?: CraftRecipe[];
        skills?: Skill[];
        error?: string;
    }> => {
        console.log('Fetching fresh admin static data from Firestore...');
        try {
            const db = getAdminDb();
            const [
                taskTypesSnapshot,
                itemsSnapshot,
                titlesSnapshot,
                craftRecipesSnapshot,
                skillsSnapshot,
            ] = await Promise.all([
                db.collection('taskTypes').get(),
                db.collection('items').get(),
                db.collection('titles').get(),
                db.collection('craftRecipes').get(),
                db.collection('skills').get(),
            ]);

            const taskTypes = taskTypesSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as TaskType));
            const items = itemsSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Item));
            const titles = titlesSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Title));
            const craftRecipes = craftRecipesSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as CraftRecipe));
            const skills = skillsSnapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Skill));

            return { taskTypes, items, titles, craftRecipes, skills };
        } catch (error: any) {
            console.error('Error fetching admin static data:', error);
            return { error: '無法獲取遊戲靜態設定資料。' };
        }
    },
    ['admin-static-data'],
    {
        revalidate: 3600, // 1 hour
        tags: ['game-data'],
    }
);


export async function getSubmissionsPaginated({ 
    limit = 20, 
    lastVisibleId, 
    userName, 
    status 
}: { 
    limit?: number; 
    lastVisibleId?: string | null; 
    userName?: string; 
    status?: 'all' | 'approved' | 'pending' | 'rejected';
}) {
    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection('tasks');

    if (userName) {
        // First, find the user ID for the given roleName. This is more index-friendly.
        const userQuery = db.collection('users').where('roleName', '==', userName).limit(1);
        const userSnapshot = await userQuery.get();

        if (userSnapshot.empty) {
            // If no user found, there can be no tasks from them.
            return { tasks: [], lastDocId: null };
        }
        
        const userId = userSnapshot.docs[0].id;
        query = query.where('userId', '==', userId);
    }

    if (status && status !== 'all') {
        // This might require a composite index if combined with userName
        query = query.where('status', '==', status);
    }
    
    query = query.orderBy('submissionDate', 'desc');

    if (lastVisibleId) {
        const lastVisibleDoc = await getDocById('tasks', lastVisibleId);
        if (lastVisibleDoc.exists) {
            query = query.startAfter(lastVisibleDoc);
        }
    }

    query = query.limit(limit);
    const snapshot = await query.get();

    const tasks = snapshot.docs.map(doc => ({
        ...doc.data(),
        id: doc.id,
        submissionDate: doc.data().submissionDate?.toDate ? doc.data().submissionDate.toDate().toISOString() : new Date().toISOString(),
    } as Task));

    const lastDocId = snapshot.docs.length === limit ? snapshot.docs[snapshot.docs.length - 1]?.id || null : null;

    return { tasks, lastDocId };
}
