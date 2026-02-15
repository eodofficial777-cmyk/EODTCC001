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
import { 
    getAdminStaticData,
    getAdminItems,
    getAdminTitles,
    getAdminTaskTypes,
    getAdminCraftRecipes,
    getAdminSkills,
    getUsersPaginated
} from '@/app/actions/get-admin-data-paginated';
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
  const [items, setItems] = useState<Item[]>([]);
  const [titles, setTitles] = useState<Title[]>([]);
  const [taskTypes, setTaskTypes] = useState<TaskType[]>([]);
  const [craftRecipes, setCraftRecipes] = useState<CraftRecipe[]>([]);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();

  const fetchSpecificData = useCallback(async (dataType: 'items' | 'titles' | 'taskTypes' | 'craftRecipes' | 'skills') => {
      try {
          let refreshed = false;
          switch (dataType) {
              case 'items':
                  setItems(await getAdminItems());
                  refreshed = true;
                  break;
              case 'titles':
                  setTitles(await getAdminTitles());
                  refreshed = true;
                  break;
              case 'taskTypes':
                  setTaskTypes(await getAdminTaskTypes());
                  refreshed = true;
                  break;
              case 'craftRecipes':
                  setCraftRecipes(await getAdminCraftRecipes());
                  refreshed = true;
                  break;
              case 'skills':
                  setSkills(await getAdminSkills());
                  refreshed = true;
                  break;
          }
          if (refreshed) {
              toast({ title: '刷新成功', description: `已更新 ${dataType} 資料。` });
          }
      } catch (e: any) {
          toast({ variant: 'destructive', title: '刷新失敗', description: e.message });
      }
  }, [toast]);

  const notificationsQuery = useMemoFirebase(() => (firestore && user ? query(collection(firestore, 'admin-notifications'), orderBy('timestamp', 'desc'), limit(50)) : null), [firestore, user]);
  const { data: notifications, mutate: mutateNotifications } = useCollection<AdminNotification>(notificationsQuery);
  
  const fetchAllStaticData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [data, userResult] = await Promise.all([
          getAdminStaticData(),
          getUsersPaginated({ limit: 10000 })
      ]);

      setItems(data.items || []);
      setTitles(data.titles || []);
      setTaskTypes(data.taskTypes || []);
      setCraftRecipes(data.craftRecipes || []);
      setSkills(data.skills || []);

      if (userResult.error) {
          console.error("Failed to fetch all users:", userResult.error);
          toast({ variant: 'destructive', title: '獲取使用者列表失敗', description: userResult.error });
      } else {
          setAllUsers(userResult.users);
      }
    } catch(e: any) {
      setError(e.message);
    } finally {
      setIsLoading(false);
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
                    allTitles={titles}
                    onItemUpdated={() => fetchSpecificData('items')}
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
                    onSkillUpdated={() => fetchSpecificData('skills')}
                    isLoading={isLoading}
                 />
              </TabsContent>
               <TabsContent value="titles">
                 <TitleManagement
                    titles={titles}
                    items={items}
                    skills={skills}
                    onTitleUpdated={() => fetchSpecificData('titles')}
                    isLoading={isLoading}
                 />
              </TabsContent>
               <TabsContent value="rewards">
                  <RewardDistribution
                    items={items}
                    titles={titles}
                    allUsers={allUsers}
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
