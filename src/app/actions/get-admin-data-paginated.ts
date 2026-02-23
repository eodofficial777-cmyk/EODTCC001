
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

interface GetSubmissionsParams {
  limit: number;
  lastVisibleId: string | null;
  userName?: string;
  status?: 'all' | 'approved' | 'pending' | 'rejected' | 'revoked';
}

export async function getSubmissionsPaginated(params: GetSubmissionsParams): Promise<{ tasks?: Task[]; lastDocId?: string | null; error?: string; }> {
  try {
    const db = getAdminDb();
    let query: FirebaseFirestore.Query = db.collection('tasks');

    // 1. 狀態篩選 (如果不是選 'all'，就加上 where 條件)
    if (params.status && params.status !== 'all') {
      query = query.where('status', '==', params.status) as any;
    }

    // 2. 玩家名稱搜尋 (關鍵修改！) 🔥
    if (params.userName) {
      // Firestore 的前綴搜尋技巧：
      // 搜尋所有 >= "Name" 且 <= "Name" + 最後一個 Unicode 字元
      query = query
        .where('userName', '>=', params.userName)
        .where('userName', '<=', params.userName + '\uf8ff') as any;
      
      // 注意：當使用範圍查詢 (>=, <=) 時，Firestore 要求必須先依照該欄位排序
      query = query.orderBy('userName');
    } else {
      // 如果沒有搜尋名字，預設依照提交時間排序
      query = query.orderBy('submissionDate', 'desc');
    }

    // 3. 分頁處理
    if (params.lastVisibleId) {
      const lastDocSnap = await db.collection('tasks').doc(params.lastVisibleId).get();
      if (lastDocSnap.exists) {
        query = query.startAfter(lastDocSnap);
      }
    }

    // 4. 限制筆數
    query = query.limit(params.limit);

    const snapshot = await query.get();
    
    // 轉換資料
    const tasks = snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        ...data,
        // 確保時間戳記轉為字串或數字，避免 Client Component 報錯
        submissionDate: data.submissionDate?.toDate?.().toISOString() || null,
        revokedAt: data.revokedAt?.toDate?.().toISOString() || null,
        rejectedAt: data.rejectedAt?.toDate?.().toISOString() || null
      } as Task;
    });

    return {
      tasks,
      lastDocId: snapshot.docs.length > 0 ? snapshot.docs[snapshot.docs.length - 1].id : null
    };

  } catch (error: any) {
    console.error('Error fetching submissions:', error);
    
    // 捕捉索引缺失錯誤 (非常重要！)
    if (error.code === 9 || (error.message && error.message.includes('index'))) {
        return { error: '系統錯誤：資料庫缺少複合索引，請通知管理員建立索引。' };
    }
    
    return { error: '讀取資料失敗: ' + error.message };
  }
}
