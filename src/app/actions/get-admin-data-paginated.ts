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


// --- GRANULAR FETCHERS ---
const revalidateOptions = { revalidate: 3600, tags: ['game-data'] };

export const getAdminTaskTypes = cache(async (): Promise<TaskType[]> => {
    console.log('Fetching admin task types...');
    const db = getAdminDb();
    const snapshot = await db.collection('taskTypes').get();
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as TaskType));
}, ['admin-task-types'], { tags: ['taskTypes'] });

export const getAdminItems = cache(async (): Promise<Item[]> => {
    console.log('Fetching admin items...');
    const db = getAdminDb();
    const snapshot = await db.collection('items').get();
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Item));
}, ['admin-items'], { tags: ['items'] });

export const getAdminTitles = cache(async (): Promise<Title[]> => {
    console.log('Fetching admin titles...');
    const db = getAdminDb();
    const snapshot = await db.collection('titles').get();
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Title));
}, ['admin-titles'], { tags: ['titles'] });

export const getAdminCraftRecipes = cache(async (): Promise<CraftRecipe[]> => {
    console.log('Fetching admin craft recipes...');
    const db = getAdminDb();
    const snapshot = await db.collection('craftRecipes').get();
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as CraftRecipe));
}, ['admin-craft-recipes'], { tags: ['craftRecipes'] });

export const getAdminSkills = cache(async (): Promise<Skill[]> => {
    console.log('Fetching admin skills...');
    const db = getAdminDb();
    const snapshot = await db.collection('skills').get();
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id } as Skill));
}, ['admin-skills'], { tags: ['skills'] });
// --- END GRANULAR FETCHERS ---

// Refactored monolithic action for initial load
export const getAdminStaticData = cache(
    async (): Promise<{
        taskTypes: TaskType[];
        items: Item[];
        titles: Title[];
        craftRecipes: CraftRecipe[];
        skills: Skill[];
    }> => {
        console.log('Fetching ALL fresh admin static data from Firestore...');
        const [
            taskTypes,
            items,
            titles,
            craftRecipes,
            skills,
        ] = await Promise.all([
            getAdminTaskTypes(),
            getAdminItems(),
            getAdminTitles(),
            getAdminCraftRecipes(),
            getAdminSkills(),
        ]);

        return { taskTypes, items, titles, craftRecipes, skills };
    },
    ['admin-static-data-all'], // New cache key for the combined fetch
    revalidateOptions
);

// Action for paginated submissions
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
