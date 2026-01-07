
'use server';

import { initAdmin } from '@/lib/firebase-admin-config';
import type { User, Task, TaskType, CraftRecipe, Skill, Title, Item, CombatEncounter, Timestamp } from '@/lib/types';

const admin = require('firebase-admin');

export async function getAdminData(): Promise<{ 
    users?: User[]; 
    taskTypes?: TaskType[]; 
    items?: Item[], 
    titles?: any[], 
    craftRecipes?: CraftRecipe[], 
    skills?: Skill[], 
    pendingTasks?: Task[], 
    combatEncounters?: CombatEncounter[],
    error?: string 
}> {
  try {
    initAdmin();
    const db = admin.firestore();

    // Fetch all required data
    const usersPromise = db.collection('users').orderBy('registrationDate', 'desc').get();
    const taskTypesPromise = db.collection('taskTypes').get();
    const itemsPromise = db.collection('items').get();
    const titlesPromise = db.collection('titles').get();
    const craftRecipesPromise = db.collection('craftRecipes').get();
    const skillsPromise = db.collection('skills').get();
    const pendingTasksPromise = db.collection('tasks').where('status', '==', 'pending').orderBy('submissionDate', 'asc').get();
    const combatEncountersPromise = db.collection('combatEncounters').orderBy('startTime', 'desc').get();


    const [usersSnapshot, taskTypesSnapshot, itemsSnapshot, titlesSnapshot, craftRecipesSnapshot, skillsSnapshot, pendingTasksSnapshot, combatEncountersSnapshot] = await Promise.all([usersPromise, taskTypesPromise, itemsPromise, titlesPromise, craftRecipesPromise, skillsPromise, pendingTasksPromise, combatEncountersPromise]);

    // Process users
    const users = usersSnapshot.docs.map((doc: any) => {
      const data = doc.data();
      return {
        ...data,
        id: doc.id,
        registrationDate: data.registrationDate?.toDate().toISOString() || new Date().toISOString(),
      } as User;
    });

    // Process task types
    const taskTypes = taskTypesSnapshot.docs.map((doc: any) => ({
      ...doc.data(),
      id: doc.id,
    } as TaskType));

    // Process items
    const items = itemsSnapshot.docs.map((doc: any) => ({
      ...doc.data(),
      id: doc.id,
    } as Item));

    // Process titles
    const titles = titlesSnapshot.docs.map((doc: any) => ({
        ...doc.data(),
        id: doc.id,
    } as Title));
    
    // Process craft recipes
    const craftRecipes = craftRecipesSnapshot.docs.map((doc: any) => ({
        ...doc.data(),
        id: doc.id,
    } as CraftRecipe));

    // Process skills
    const skills = skillsSnapshot.docs.map((doc: any) => ({
      ...doc.data(),
      id: doc.id,
    } as Skill));

    // Process pending tasks
    const pendingTasks = pendingTasksSnapshot.docs.map((doc: any) => {
       const data = doc.data();
        return {
            ...data,
            id: doc.id,
            submissionDate: data.submissionDate?.toDate().toISOString() || new Date().toISOString(),
        } as Task;
    });
    
    // Process combat encounters
    const combatEncounters = combatEncountersSnapshot.docs.map((doc: any) => {
       const data = doc.data();
       return {
         ...data,
         id: doc.id,
         startTime: (data.startTime as Timestamp)?.toDate().toISOString() || null,
         preparationEndTime: (data.preparationEndTime as Timestamp)?.toDate().toISOString() || null,
         endTime: (data.endTime as Timestamp)?.toDate().toISOString() || null,
       } as CombatEncounter;
    });


    return { users, taskTypes, items, titles, craftRecipes, skills, pendingTasks, combatEncounters };
  } catch (error: any) {
    console.error('Error fetching admin data with Admin SDK:', error);
    let errorMessage = '無法獲取管理員資料。';
    if (error.message) {
        errorMessage = `後端發生錯誤，無法讀取資料： ${error.message}`;
    }
    return { error: errorMessage };
  }
}
