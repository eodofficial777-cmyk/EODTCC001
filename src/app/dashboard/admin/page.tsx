'use client';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs';
import { useToast } from '@/hooks/use-toast';
import { useState, useEffect, useCallback } from 'react';
import { getAdminStaticData } from '@/app/actions/get-admin-data-paginated';
import Link from 'next/link';
import type { User, TaskType, Item, CraftRecipe, Skill, Title, AdminNotification } from '@/lib/types';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Terminal, Hammer, PackagePlus, WandSparkles, History, Award, Swords, Sparkles, Trophy, Bell, ShieldCheck, Archive } from 'lucide-react';
import { useDoc, useFirestore, useMemoFirebase, useCollection, useUser } from '@/firebase';
import { doc, collection, query, orderBy, limit, writeBatch } from 'firebase/firestore';
import { Skeleton } from '@/components/ui/skeleton';

import AccountApproval from './components/AccountApproval';
import AdminNotifications from './components/AdminNotifications';
import TaskManagement from './components/TaskManagement';
import StoreManagement from './components/StoreManagement';
import CraftingManagement from './components/CraftingManagement';
import SkillManagement from './components/SkillManagement';
import TitleManagement from './components/TitleManagement';
import BattleManagement from './components/BattleManagement';
import RewardDistribution from './components/RewardDistribution';
import SubmissionManagement from './components/SubmissionManagement';


export default function AdminPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [titles, setTitles] = useState<Title[]>([]);
  const [taskTypes, setTaskTypes] = useState<TaskType[]>([]);
  const [craftRecipes, setCraftRecipes] = useState<CraftRecipe[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  const handleLocalItemUpdate = (updatedItem: Partial<Item> & { _delete?: boolean }) => {
    setItems((prevItems) => {
      if (updatedItem._delete) {
        return prevItems.filter((i) => i.id !== updatedItem.id);
      }
      
      const index = prevItems.findIndex((i) => i.id === updatedItem.id);
      if (index > -1) {
        const newItems = [...prevItems];
        newItems[index] = { ...newItems[index], ...updatedItem } as Item;
        return newItems;
      } else {
        return [...prevItems, updatedItem as Item];
      }
    });
  };

  const handleLocalSkillUpdate = (updatedSkill: Partial<Skill> & { _delete?: boolean }) => {
    setSkills((prevSkills) => {
        if (updatedSkill._delete) {
            return prevSkills.filter((s) => s.id !== updatedSkill.id);
        }
        const index = prevSkills.findIndex((s) => s.id === updatedSkill.id);
        if (index > -1) {
            const newSkills = [...prevSkills];
            newSkills[index] = { ...newSkills[index], ...updatedSkill } as Skill;
            return newSkills;
        } else {
            return [...prevSkills, updatedSkill as Skill];
        }
    });
  };
  
  const handleLocalTitleUpdate = (updatedTitle: Partial<Title> & { _delete?: boolean }) => {
    setTitles((prevTitles) => {
        if (updatedTitle._delete) {
            return prevTitles.filter((t) => t.id !== updatedTitle.id);
        }
        const index = prevTitles.findIndex((t) => t.id === updatedTitle.id);
        if (index > -1) {
            const newTitles = [...prevTitles];
            newTitles[index] = { ...newTitles[index], ...updatedTitle } as Title;
            return newTitles;
        } else {
            return [...prevTitles, updatedTitle as Title];
        }
    });
  };

  const notificationsQuery = useMemoFirebase(() => (firestore && user ? query(collection(firestore, 'admin-notifications'), orderBy('timestamp', 'desc'), limit(50)) : null), [firestore, user]);
  const { data: notifications, mutate: mutateNotifications } = useCollection<AdminNotification>(notificationsQuery);
  
  const fetchAllStaticData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const result = await getAdminStaticData();
      if (result.error) throw new Error(result.error);
      const data = result as {
          taskTypes: TaskType[];
          items: Item[];
          titles: Title[];
          craftRecipes: CraftRecipe[];
          skills: Skill[];
          users: User[];
      };
      setUsers(data.users || []);
      setItems(result.items || []);
      setTitles(result.titles || []);
      setTaskTypes(result.taskTypes || []);
      setCraftRecipes(result.craftRecipes || []);
      setSkills(result.skills || []);
    } catch(e: any) {
      setError(e.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchSpecificData = useCallback(async (dataType: 'items' | 'titles' | 'taskTypes' | 'craftRecipes' | 'skills' | 'users') => {
      const result = await getAdminStaticData(); // This still fetches all, but it's a single server trip
      if (result.error) {
          toast({ variant: 'destructive', title: '刷新失敗', description: result.error });
          return;
      }
      switch(dataType) {
          case 'items': setItems(result.items || []); break;
          case 'titles': setTitles(result.titles || []); break;
          case 'taskTypes': setTaskTypes(result.taskTypes || []); break;
          case 'craftRecipes': setCraftRecipes(result.craftRecipes || []); break;
          case 'skills': setSkills(result.skills || []); break;
      }
  }, [toast]);


  useEffect(() => {
    fetchAllStaticData();
  }, [fetchAllStaticData]);

  const handleMarkNotificationRead = async (id: string) => {
    if (!firestore) return;
    const batch = writeBatch(firestore);
    const notifRef = doc(firestore, 'admin-notifications', id);
    batch.update(notifRef, { read: true });
    await batch.commit();
    mutateNotifications();
  };

  if (isLoading) {
    return (
        <div className="w-full">
            <Card>
                <CardHeader>
                    <Skeleton className="h-10 w-48" />
                    <Skeleton className="h-5 w-72" />
                </CardHeader>
                <CardContent>
                    <Skeleton className="h-10 w-full mb-4" />
                    <Skeleton className="h-96 w-full" />
                </CardContent>
            </Card>
        </div>
    )
  }

  if (error) {
     return (
      <Alert variant="destructive">
        <Terminal className="h-4 w-4" />
        <AlertTitle>讀取管理資料失敗</AlertTitle>
        <AlertDescription>
          <pre className="mt-2 text-xs bg-black/20 p-2 rounded-md font-mono">{error}</pre>
        </AlertDescription>
      </Alert>
    );
  }
  
  const tabs = [
    { value: 'notifications', label: '系統通知', icon: Bell },
    { value: 'accounts', label: '帳號審核', icon: ShieldCheck },
    { value: 'tasks', label: '任務中心', icon: Hammer },
    { value: 'submissions', label: '投稿管理', icon: Archive },
    { value: 'store', label: '商店道具', icon: PackagePlus },
    { value: 'crafting', label: '裝備合成', icon: WandSparkles },
    { value: 'battle', label: '共鬥管理', icon: Swords },
    { value: 'skills', label: '技能管理', icon: Sparkles },
    { value: 'titles', label: '稱號管理', icon: Trophy },
    { value: 'rewards', label: '獎勵發放', icon: Award },
    { value: 'history', label: '歷史紀錄', icon: History },
  ];

  return (
    <div className="w-full">
      <Card>
        <CardHeader>
          <CardTitle className="font-headline">管理員後台</CardTitle>
          <CardDescription>
            管理遊戲的各個方面。此頁面僅供管理員存取。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="accounts" className="w-full">
            <TabsList className="flex flex-wrap h-auto sm:grid sm:h-auto sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-11">
              {tabs.map(tab => (
                <TabsTrigger key={tab.value} value={tab.value}>{tab.label}</TabsTrigger>
              ))}
            </TabsList>

            <div className="mt-4 p-4 border rounded-md min-h-[400px]">
              <TabsContent value="notifications">
                 <AdminNotifications notifications={notifications || []} onMarkRead={handleMarkNotificationRead} />
              </TabsContent>
              <TabsContent value="accounts">
                <AccountApproval />
              </TabsContent>
              <TabsContent value="tasks">
                <TaskManagement
                    taskTypes={taskTypes}
                    items={items}
                    titles={titles}
                    onRefresh={() => fetchSpecificData('taskTypes')}
                />
              </TabsContent>
              <TabsContent value="submissions">
                <SubmissionManagement taskTypes={taskTypes} />
              </TabsContent>
              <TabsContent value="store">
                 <StoreManagement
                    items={items}
                    onItemUpdated={handleLocalItemUpdate}
                    isLoading={isLoading}
                 />
              </TabsContent>
               <TabsContent value="crafting">
                 <CraftingManagement
                    items={items}
                    craftRecipes={craftRecipes}
                    onRefresh={() => fetchSpecificData('craftRecipes')}
                    isLoading={isLoading}
                 />
              </TabsContent>
              <TabsContent value="battle">
                 <BattleManagement 
                    allItems={items}
                    allTitles={titles}
                 />
              </TabsContent>
              <TabsContent value="history">
                <Link href="/dashboard/admin/history">前往歷史賽季與資料庫管理</Link>
              </TabsContent>
               <TabsContent value="skills">
                 <SkillManagement
                    skills={skills}
                    onSkillUpdated={handleLocalSkillUpdate}
                    isLoading={isLoading}
                 />
              </TabsContent>
               <TabsContent value="titles">
                 <TitleManagement
                    titles={titles}
                    items={items}
                    onTitleUpdated={handleLocalTitleUpdate}
                    isLoading={isLoading}
                 />
              </TabsContent>
               <TabsContent value="rewards">
                  <RewardDistribution
                    items={items}
                    titles={titles}
                    isLoading={isLoading}
                    onRefreshUsers={() => fetchAllStaticData()}
                  />
              </TabsContent>
            </div>
          </Tabs>
        </CardContent>
      </Card>
    </div>
  );
}
