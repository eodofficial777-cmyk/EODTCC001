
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
import { Shield, Gem, ScrollText, Package, Edit } from 'lucide-react';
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
import { getGameData } from '../actions/get-game-data';
import { ChangeTitleDialog } from '@/components/game/change-title-dialog';
import { EditProfileDialog } from '@/components/game/edit-profile-dialog';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { updateItemCustomNote } from '@/app/actions/settings/update-custom-names';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';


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

const itemTypeTranslations: { [key in Item['itemTypeId']]: string } = {
  equipment: '裝備',
  consumable: '戰鬥道具',
  special: '特殊道具',
  stat_boost: '能力提升',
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

  // --- State for editing item note ---
  const [editingItem, setEditingItem] = useState<{ id: string; name: string; currentNote: string } | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [isNoteSaving, setIsNoteSaving] = useState(false);
  // ---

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
      
      const CACHE_KEY = 'dashboard_game_data';
      const CACHE_TIME_KEY = 'dashboard_game_data_time';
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

      const { data: rawData, error } = await getGameData();
      if (error) {
        toast({
          variant: 'destructive',
          title: '錯誤',
          description: `無法載入遊戲資料: ${error}`,
        });
      } else {
        const data = rawData ? { items: rawData.items, titles: rawData.titles } : null;
        setGameMetadata(data);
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
    }).filter(item => item.data);
  }, [userData?.items, gameMetadata?.items]);

  const { equipmentItems, consumableItems, specialItems, statBoostItems } = useMemo(() => {
    if (!processedInventory) return { equipmentItems: [], consumableItems: [], specialItems: [], statBoostItems: [] };
    
    const equipmentItems = processedInventory.filter(item => item.data?.itemTypeId === 'equipment');
    const consumableItems = processedInventory.filter(item => item.data?.itemTypeId === 'consumable');
    const specialItems = processedInventory.filter(item => item.data?.itemTypeId === 'special');
    const statBoostItems = processedInventory.filter(item => item.data?.itemTypeId === 'stat_boost');

    return { equipmentItems, consumableItems, specialItems, statBoostItems };
  }, [processedInventory]);

  const itemTabs = [
    { type: 'equipment', label: itemTypeTranslations.equipment, items: equipmentItems },
    { type: 'consumable', label: itemTypeTranslations.consumable, items: consumableItems },
    { type: 'special', label: itemTypeTranslations.special, items: specialItems },
    { type: 'stat_boost', label: itemTypeTranslations.stat_boost, items: statBoostItems },
  ];
  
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
  
  const handleOpenNoteDialog = (itemData: Item) => {
    const currentNote = userData?.customItemNotes?.[itemData.id] || '';
    setEditingItem({
        id: itemData.id,
        name: itemData.name,
        currentNote: currentNote
    });
    setNoteInput(currentNote);
  };
  
  const handleSaveNote = async () => {
    if (!editingItem || !user) return;
    
    setIsNoteSaving(true);
    try {
        const result = await updateItemCustomNote({
            userId: user.uid,
            itemId: editingItem.id,
            customNote: noteInput,
        });
        if (result.error) throw new Error(result.error);
        
        toast({ title: '成功', description: '物品備註已更新。'});
        mutate();
        setEditingItem(null);
    } catch (error: any) {
        toast({ variant: 'destructive', title: '更新失敗', description: error.message });
    } finally {
        setIsNoteSaving(false);
    }
  };

  const isLoading = isUserLoading || isUserDataLoading || isMetadataLoading;
  
  const renderItemGrid = (items: typeof processedInventory) => {
    if (isLoading) {
      return (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 mt-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="aspect-square w-full" />
          ))}
        </div>
      );
    }

    if (items.length === 0) {
      return (
        <div className="text-center text-muted-foreground py-10 mt-4">
          <Package className="mx-auto h-8 w-8 mb-2" />
          <p>此分類沒有物品</p>
        </div>
      );
    }
    
    return (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 mt-4">
            {items.map(({ id, count, data }) => {
                if (!data) return null;
                const isUsable = data.itemTypeId === 'stat_boost' || (data.itemTypeId === 'special' && data.isUsable === true);
                const customNote = userData?.customItemNotes?.[data.id];
                const displayName = customNote || data.name;
                
                return (
                    <TooltipProvider key={id}>
                        <Tooltip>
                            <TooltipTrigger asChild>
                                <div className="overflow-hidden rounded-lg border group relative cursor-pointer">
                                    <div className="aspect-square w-full bg-muted">
                                        {data.imageUrl ? (
                                            <Image src={data.imageUrl} alt={data.name} fill className="object-cover" />
                                        ) : <Package className="w-full h-full text-muted-foreground/30 p-4"/> }
                                    </div>
                                    <div className="absolute bottom-0 left-0 right-0 bg-black/60 p-2 text-white backdrop-blur-sm">
                                        <p className="font-semibold truncate text-xs">{displayName}</p>
                                    </div>
                                    {count > 1 && (
                                        <Badge variant="secondary" className="absolute top-1 right-1">{count}</Badge>
                                    )}
                                    {isUsable && (
                                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                            <Button size="sm" onClick={() => handleUseItem(id)} disabled={isUsingItem === id}>
                                                {isUsingItem === id ? '...' : '使用'}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            </TooltipTrigger>
                            <TooltipContent className="max-w-xs">
                                <div className="flex justify-between items-start">
                                    <div>
                                        <p className="font-bold">{displayName}</p>
                                        {customNote && <p className="text-xs text-muted-foreground">(原名: {data.name})</p>}
                                    </div>
                                    <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => handleOpenNoteDialog(data)}><Edit className="h-4 w-4"/></Button>
                                </div>
                                <p className="text-xs text-muted-foreground my-2">{data.description}</p>
                                <Separator/>
                                <div className="mt-2 text-primary-foreground/80 bg-primary/20 p-2 rounded-md space-y-1">
                                <span className="font-semibold text-foreground">效果：</span>
                                {data.effects && data.effects.length > 0 ? (
                                    <ul className="list-disc pl-4 text-foreground/90">
                                        {data.effects.map((effect: any, index: number) => (
                                            <li key={index}>{formatEffect(effect)}</li>
                                        ))}
                                    </ul>
                                ) : <p className="text-foreground/90">無</p>}
                                </div>
                            </TooltipContent>
                        </Tooltip>
                    </TooltipProvider>
                );
            })}
        </div>
      );
  };


  return (
    <>
      <Dialog open={!!secretContent} onOpenChange={(open) => !open && setSecretContent(null)}>
        <DialogContent className="sm:max-w-xl md:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{secretContent?.title}</DialogTitle>
          </DialogHeader>
          <ScrollArea className="max-h-[60vh] rounded-md border p-4">
            <div className="whitespace-pre-wrap">{secretContent?.content}</div>
          </ScrollArea>
          <DialogFooter>
             <DialogClose asChild><Button>關閉</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      
      <Dialog open={!!editingItem} onOpenChange={(open) => !open && setEditingItem(null)}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle>編輯「{editingItem?.name}」的備註</DialogTitle>
            </DialogHeader>
            <div className="py-4 space-y-2">
                <Label htmlFor="item-note">自定義備註 (最多10個字)</Label>
                <Input 
                    id="item-note"
                    value={noteInput}
                    onChange={e => setNoteInput(e.target.value)}
                    maxLength={10}
                />
            </div>
            <DialogFooter>
                <DialogClose asChild><Button variant="ghost">取消</Button></DialogClose>
                <Button onClick={handleSaveNote} disabled={isNoteSaving}>
                    {isNoteSaving ? '儲存中...' : '儲存'}
                </Button>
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
                <Tabs defaultValue="equipment" className="w-full">
                    <TabsList className="grid w-full grid-cols-4">
                       {itemTabs.map(tab => (
                         <TabsTrigger key={tab.type} value={tab.type} disabled={tab.items.length === 0}>{tab.label}</TabsTrigger>
                       ))}
                    </TabsList>
                     {itemTabs.map(tab => (
                        <TabsContent key={tab.type} value={tab.type}>
                            {renderItemGrid(tab.items)}
                        </TabsContent>
                    ))}
                </Tabs>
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
