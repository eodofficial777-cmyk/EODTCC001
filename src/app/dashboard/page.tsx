
'use client';

import Image from 'next/image';
import Link from 'next/link';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Button } from '@/components/ui/button';
import { Shield, Gem, ScrollText, Package } from 'lucide-react';
import { useDoc, useFirestore, useUser, useMemoFirebase } from '@/firebase';
import { doc, collection, query, orderBy, limit, getDocs } from 'firebase/firestore';
import { FACTIONS, RACES } from '@/lib/game-data';
import { Skeleton } from '@/components/ui/skeleton';
import type { Item, AttributeEffect, CombatEffect, Title, ActivityLog } from '@/lib/types';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useState, useMemo, useEffect } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useItem } from '../actions/use-item';
import { getGameMetadata } from '../actions/get-game-metadata';
import { ChangeTitleDialog } from '@/components/game/change-title-dialog';
import { EditProfileDialog } from '@/components/game/edit-profile-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from '@/components/ui/dialog';


function formatEffect(effect: AttributeEffect | CombatEffect): string {
    if ('attribute' in effect) {
        const attrEffect = effect as AttributeEffect;
        if (attrEffect.operator === '*') {
            const percentage = (Number(attrEffect.value) - 1) * 100;
            const sign = percentage >= 0 ? '+' : '';
            return `${attrEffect.attribute.toUpperCase()} ${sign}${percentage.toFixed(0)}%`;
        }
        const op = attrEffect.operator === 'd' ? `d${attrEffect.value}` : `${attrEffect.operator}${attrEffect.value}`;
        return `${attrEffect.attribute.toUpperCase()} ${op}`;
    }

    const combatEffect = effect as CombatEffect;
    let description = '';

    if (combatEffect.effectType === 'CHANCE_DMG') {
        description = `${combatEffect.probability || 100}%機率`;
    } else if (combatEffect.probability && combatEffect.probability < 100) {
        description = `${combatEffect.probability}%機率`;
    }

    switch (combatEffect.effectType) {
        case 'HEAL':
            description += `恢復 ${combatEffect.value} HP`;
            break;
        case 'COST':
            description += `消耗 ${combatEffect.value} HP`;
            break;
        case 'DIRECT_DMG':
            description += `造成 ${combatEffect.value} 點直接傷害`;
            break;
        case 'CHANCE_DMG':
            description += `造成 ${combatEffect.value} 點傷害`;
            break;
        case 'ATK_BUFF':
            description += `提升攻擊力 ${Number(combatEffect.value) * 100}%`;
            break;
        case 'DEF_BUFF':
            description += `減少受到傷害 ${Number(combatEffect.value) * 100}%`;
            break;
        case 'ATK_DEBUFF':
            description += `降低攻擊力 ${Number(combatEffect.value) * 100}%`;
            break;
        case 'DEF_DEBUFF':
            description += `增加受到傷害 ${Number(combatEffect.value) * 100}%`;
            break;
        default:
             return '未知效果';
    }

    if (combatEffect.duration) {
        description += `，持續 ${combatEffect.duration} 回合`;
    }

    return description.trim();
}

const itemTypeTranslations: { [key in Item['itemTypeId']]: { name: string; color: string } } = {
  equipment: { name: '裝備', color: 'bg-blue-600' },
  consumable: { name: '戰鬥道具', color: 'bg-green-600' },
  special: { name: '特殊道具', color: 'bg-purple-600' },
  stat_boost: { name: '能力提升', color: 'bg-yellow-500' },
};


export default function DashboardPage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  
  const [isTitleDialogOpen, setIsTitleDialogOpen] = useState(false);
  const [isProfileDialogOpen, setIsProfileDialogOpen] = useState(false);

  const [gameMetadata, setGameMetadata] = useState<{items: Item[], titles: Title[]} | null>(null);
  const [isMetadataLoading, setIsMetadataLoading] = useState(true);

  const [recentLogs, setRecentLogs] = useState<ActivityLog[]>([]);
  const [isLogsLoading, setIsLogsLoading] = useState(true);
  
  const [secretContent, setSecretContent] = useState<{title: string, content: string} | null>(null);

  // Keep user data real-time
  const userDocRef = useMemoFirebase(
    () => (user ? doc(firestore, `users/${user.uid}`) : null),
    [user, firestore]
  );
  const { data: userData, isLoading: isUserDataLoading, mutate } = useDoc(userDocRef);

  // Fetch static game data with caching on mount
  useEffect(() => {
    const fetchMetadata = async () => {
      setIsMetadataLoading(true);
      
      const CACHE_KEY = 'game_metadata_cache';
      const CACHE_TIME_KEY = 'game_metadata_time';
      const CACHE_DURATION = 1000 * 60 * 60; // 1 hour

      try {
        const cachedTime = localStorage.getItem(CACHE_TIME_KEY);
        const cachedData = localStorage.getItem(CACHE_KEY);

        if (cachedData && cachedTime && (Date.now() - parseInt(cachedTime)) < CACHE_DURATION) {
          setGameMetadata(JSON.parse(cachedData));
          setIsMetadataLoading(false);
          return;
        }
      } catch (error) {
        console.warn("Could not read from localStorage cache", error);
      }

      const { data, error } = await getGameMetadata();
      if (error) {
        toast({
          variant: 'destructive',
          title: '錯誤',
          description: `無法載入遊戲資料: ${error}`,
        });
      } else {
        setGameMetadata(data || { items: [], titles: [] });
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(data));
            localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
        } catch (error) {
            console.warn("Could not write to localStorage cache", error);
        }
      }
      setIsMetadataLoading(false);
    };

    fetchMetadata();
  }, [toast]);
  
  // Fetch recent logs once on mount or when user changes
  useEffect(() => {
    if (!user || !firestore) return;

    const fetchLogs = async () => {
        setIsLogsLoading(true);
        try {
            const logsQuery = query(
                collection(firestore, `users/${user.uid}/activityLogs`),
                orderBy('timestamp', 'desc'),
                limit(5)
            );
            const querySnapshot = await getDocs(logsQuery);
            const logs = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as ActivityLog));
            setRecentLogs(logs);
        } catch (error) {
            console.error("Error fetching logs: ", error);
            toast({ variant: 'destructive', title: '錯誤', description: '無法讀取最近的活動紀錄。' });
        } finally {
            setIsLogsLoading(false);
        }
    };
    
    fetchLogs();
  }, [user, firestore, toast]);

  
  const [isUsingItem, setIsUsingItem] = useState<string | null>(null);

  const faction = userData?.factionId ? FACTIONS[userData.factionId as keyof typeof FACTIONS] : null;
  const race = userData?.raceId ? RACES[userData.raceId as keyof typeof RACES] : null;
  
  const currentTitleId = userData?.titles?.[0];
  const currentTitle = gameMetadata?.titles?.find(t => t.id === currentTitleId);
  
  const processedInventory = useMemo(() => {
    if (!userData?.items || !gameMetadata?.items) return [];
    
    const itemCounts: { [id: string]: number } = userData.items.reduce((acc, id) => {
        acc[id] = (acc[id] || 0) + 1;
        return acc;
    }, {} as { [id: string]: number });

    const allItemsMap = new Map(gameMetadata.items.map(item => [item.id, item]));

    return Object.keys(itemCounts).map(id => {
        const itemData = allItemsMap.get(id);
        return {
            id: id,
            count: itemCounts[id],
            data: itemData
        }
    }).filter(item => item.data); // Filter out items that might not exist in allItems yet
  }, [userData?.items, gameMetadata?.items]);
  
  const handleUseItem = async (itemId: string) => {
    if (!user) return;
    setIsUsingItem(itemId);
    try {
      const result = await useItem({ userId: user.uid, itemId });
      if (result.error) throw new Error(result.error);
      
      if (result.type === 'secret_text') {
          const itemData = gameMetadata?.items.find(i => i.id === itemId);
          setSecretContent({
              title: `來自「${itemData?.name || '未知物品'}」的秘密`,
              content: result.message
          });
      } else {
        toast({
          title: '使用成功！',
          description: result.message,
        });
      }
      
      mutate();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: '使用失敗',
        description: error.message,
      });
    } finally {
      setIsUsingItem(null);
    }
  };


  const isLoading = isUserLoading || isUserDataLoading || isMetadataLoading;

  return (
    <>
      <Dialog open={!!secretContent} onOpenChange={(open) => !open && setSecretContent(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{secretContent?.title}</DialogTitle>
          </DialogHeader>
          <div className="py-4 whitespace-pre-wrap">{secretContent?.content}</div>
          <DialogFooter>
             <DialogClose asChild><Button>關閉</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      {user && userData && (
         <EditProfileDialog 
            user={user} 
            userData={userData}
            onProfileChanged={mutate}
            isOpen={isProfileDialogOpen}
            onOpenChange={setIsProfileDialogOpen}
        />
      )}
      {user && userData && gameMetadata?.titles && (
        <ChangeTitleDialog
            user={user}
            userData={userData}
            allTitles={gameMetadata.titles}
            onTitleChanged={mutate}
            isOpen={isTitleDialogOpen}
            onOpenChange={setIsTitleDialogOpen}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="font-headline">角色資訊</CardTitle>
              <CardDescription>您的角色概覽</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center text-center">
              {isLoading ? (
                  <Skeleton className="h-[150px] w-[150px] rounded-full mb-4" />
              ) : (
                userData?.avatarUrl && (
                  <div className="relative w-[150px] h-[150px] mb-4">
                    <Image
                      src={userData.avatarUrl}
                      alt={userData.roleName ?? '角色頭像'}
                      fill
                      className="rounded-full border-4 border-primary/50 shadow-lg object-cover"
                    />
                  </div>
                )
              )}
              {isLoading ? (
                  <Skeleton className="h-8 w-32 mb-1" />
              ) : (
                  <h3 className="text-2xl font-bold font-headline">{userData?.roleName}</h3>
              )}
              {isLoading ? (
                <Skeleton className="h-4 w-20" />
              ) : (
                <p className="text-sm text-muted-foreground">
                  #{userData?.characterId?.toString().padStart(3, '0')}
                </p>
              )}
              {isLoading ? (
                  <Skeleton className="h-5 w-24" />
              ) : (
                   <Link href={userData?.plurkInfo || '#'} target="_blank" className="text-muted-foreground hover:underline">
                    {userData?.plurkInfo.replace('https://www.plurk.com/', '@')}
                  </Link>
              )}
              <div className="flex gap-2 mt-2">
                {isLoading ? (
                  <>
                    <Skeleton className="h-6 w-20" />
                    <Skeleton className="h-6 w-20" />
                  </>
                ) : (
                  <>
                    {faction && <Badge style={{ backgroundColor: faction.color, color: 'white' }}>{faction.name}</Badge>}
                    {race && <Badge variant="secondary">種族：{race.name}</Badge>}
                  </>
                )}
              </div>
              <Separator className="my-4" />
               <div className="text-left w-full">
                <h4 className="font-semibold mb-2 text-center">當前稱號</h4>
                 {isLoading ? <Skeleton className="h-7 w-36 mx-auto" /> : <p className="text-center text-primary text-lg font-medium">{currentTitle?.name ?? '無'}</p>}
                 {user && userData && gameMetadata?.titles && userData.titles && userData.titles.length > 0 && 
                    <Button size="sm" variant="outline" className="w-full mt-2" onClick={() => setIsTitleDialogOpen(true)}>更換稱號</Button>
                 }
              </div>
            </CardContent>
            <CardFooter>
               {user && userData && 
                  <Button variant="outline" className="w-full" onClick={() => setIsProfileDialogOpen(true)}>編輯個人資料</Button>
               }
            </CardFooter>
          </Card>
        </div>

        <div className="lg:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="font-headline">資源</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-4">
                <div className="flex items-center justify-between p-4 rounded-lg bg-card-foreground/5">
                  <div className="flex items-center gap-3">
                    <Shield className="h-7 w-7 text-primary" />
                    <span className="font-medium text-lg">榮譽點</span>
                  </div>
                  {isLoading ? <Skeleton className="h-7 w-24" /> : <span className="text-2xl font-bold font-mono">{userData?.honorPoints?.toLocaleString() ?? '0'}</span>}
                </div>
                 <div className="flex items-center justify-between p-4 rounded-lg bg-card-foreground/5">
                  <div className="flex items-center gap-3">
                    <Gem className="h-7 w-7 text-primary" />
                    <span className="font-medium text-lg">貨幣</span>
                  </div>
                  {isLoading ? <Skeleton className="h-7 w-24" /> : <span className="text-2xl font-bold font-mono">{userData?.currency?.toLocaleString() ?? '0'}</span>}
                </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="font-headline">背包</CardTitle>
               <CardDescription>您目前持有的物品</CardDescription>
            </CardHeader>
            <CardContent>
               <TooltipProvider>
                  {isLoading ? (
                    <div className="space-y-2">
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                      <Skeleton className="h-12 w-full" />
                    </div>
                  ) : processedInventory.length > 0 ? (
                    <ul className="space-y-2 text-sm">
                      {processedInventory.map(({ id, count, data }) => {
                         if (!data) return null;
                         const itemTypeInfo = data.itemTypeId ? itemTypeTranslations[data.itemTypeId] : { name: '道具', color: 'bg-gray-500' };
                         const isUsable = data.itemTypeId === 'stat_boost' || (data.itemTypeId === 'special' && data.isUsable === true);
                         return (
                            <Tooltip key={id}>
                              <TooltipTrigger asChild>
                                <li className="flex items-center justify-between bg-card-foreground/5 p-2 rounded-md cursor-default">
                                  <div className="flex items-center gap-3">
                                    <Badge className={`${itemTypeInfo.color} text-white`}>{itemTypeInfo.name}</Badge>
                                    <span>{data.name}</span>
                                    <span className="font-mono text-muted-foreground">x{count}</span>
                                  </div>
                                  {isUsable && (
                                     <Button type="button" size="sm" onClick={() => handleUseItem(id)} disabled={isUsingItem === id}>
                                       {isUsingItem === id ? '使用中...' : '使用'}
                                     </Button>
                                  )}
                                </li>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-xs">
                                <p className="font-bold">{data.name}</p>
                                <p className="text-xs text-muted-foreground mb-2">{data.description}</p>
                                <Separator/>
                                 <div className="mt-2 text-primary-foreground/80 bg-primary/20 p-2 rounded-md space-y-1">
                                  <span className="font-semibold text-foreground">效果：</span>
                                  {data.effects && data.effects.length > 0 ? (
                                      <ul className="list-disc pl-4 text-foreground/90">
                                          {data.effects.map((effect, index) => (
                                              <li key={index}>{formatEffect(effect)}</li>
                                          ))}
                                      </ul>
                                  ) : <p className="text-foreground/90">無</p>}
                                 </div>
                              </TooltipContent>
                            </Tooltip>
                         )
                      })}
                    </ul>
                  ) : (
                    <div className="text-center text-muted-foreground py-4">
                      <Package className="mx-auto h-8 w-8 mb-2" />
                      <p>背包是空的</p>
                    </div>
                  )}
               </TooltipProvider>
            </CardContent>
          </Card>
          
          <Card>
            <CardHeader>
              <CardTitle className="font-headline">紀錄</CardTitle>
              <CardDescription>您最近的活動與獲得獎勵</CardDescription>
            </CardHeader>
            <CardContent>
               {isLogsLoading || isLoading ? (
                 <div className="space-y-2">
                   <Skeleton className="h-10 w-full" />
                   <Skeleton className="h-10 w-full" />
                   <Skeleton className="h-10 w-full" />
                 </div>
               ) : recentLogs && recentLogs.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>日期</TableHead>
                      <TableHead>描述</TableHead>
                      <TableHead className="text-right">變更</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {recentLogs.map((log: any) => (
                      <TableRow key={log.id}>
                        <TableCell className="text-muted-foreground">
                          {new Date(log.timestamp.toDate()).toLocaleDateString()}
                        </TableCell>
                        <TableCell>{log.description}</TableCell>
                        <TableCell className="text-right font-mono">{log.change}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
               ) : (
                  <div className="text-center text-muted-foreground py-8">
                    <ScrollText className="mx-auto h-10 w-10 mb-4" />
                    <p>沒有任何活動紀錄</p>
                  </div>
               )}
            </CardContent>
             <CardFooter>
              <Button asChild className="w-full">
                <Link href="/dashboard/activity-log">
                  <ScrollText className="mr-2"/>
                  查看所有紀錄
                </Link>
              </Button>
            </CardFooter>
          </Card>
        </div>
      </div>
    </>
  );
}

    