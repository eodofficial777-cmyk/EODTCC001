
'use client';

import Image from 'next/image';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Gem, Users } from 'lucide-react';
import { useUser, useFirestore, useDoc, useMemoFirebase } from '@/firebase';
import { doc } from 'firebase/firestore';
import type { Item, AttributeEffect, CombatEffect } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { RACES } from '@/lib/game-data';
import { useToast } from '@/hooks/use-toast';
import { buyItem } from '@/app/actions/buy-item';
import { getGameData } from '@/app/actions/get-game-data';
import { useState, useMemo, useEffect } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';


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

const ItemCard = ({ item, userData, onBuy, isBuying }: { item: Item, userData: any, onBuy: (item: Item) => void, isBuying: boolean }) => {
    const raceName = item.raceId === 'all' ? '通用' : RACES[item.raceId as keyof typeof RACES]?.name || '未知';
    const itemTypeName = itemTypeTranslations[item.itemTypeId] || '道具';
    const canAfford = userData.currency >= item.price;
    const meetsRaceRequirement = item.raceId === 'all' || userData.raceId === item.raceId;
    const isEquipmentAndOwned = item.itemTypeId === 'equipment' && userData.items?.includes(item.id);
    const canBuy = canAfford && meetsRaceRequirement && !isEquipmentAndOwned && !isBuying;
    
    let disabledTooltip = '';
    if (isEquipmentAndOwned) disabledTooltip = '已擁有';
    else if (!canAfford) disabledTooltip = '貨幣不足';
    else if (!meetsRaceRequirement) disabledTooltip = '種族不符';

    return (
      <Card key={item.id} className="flex flex-col overflow-hidden">
        <div className="relative aspect-square w-full">
          {item.imageUrl ? (
            <Image
              src={item.imageUrl}
              alt={item.name}
              width={400}
              height={400}
              className="object-cover w-full h-full"
            />
          ) : (
              <div className="w-full h-full bg-muted flex items-center justify-center">
                  <span className="text-muted-foreground text-sm">沒有圖片</span>
              </div>
          )}
           <Badge className="absolute top-2 right-2">{itemTypeName}</Badge>
        </div>
        <CardHeader>
          <CardTitle className="font-headline">{item.name}</CardTitle>
          <CardDescription>{item.description}</CardDescription>
        </CardHeader>
        <CardContent className="flex-grow space-y-4 min-h-24">
           <div className="text-sm space-y-1">
            <span className="font-semibold">效果：</span>
            {item.effects && item.effects.length > 0 ? (
                <ul className="list-disc pl-5 space-y-1 text-muted-foreground">
                    {item.effects.map((effect, index) => (
                        <li key={index}>{formatEffect(effect)}</li>
                    ))}
                </ul>
            ) : <p className="text-muted-foreground">無</p>}
           </div>
            <div className="flex items-center gap-2 text-xs text-muted-foreground pt-2">
                <Users className="h-4 w-4" />
                <span>種族限制：{raceName}</span>
            </div>
        </CardContent>
        <CardFooter className="flex justify-between items-center">
          <div className="flex items-center gap-1 font-mono text-lg font-bold text-primary">
            <Gem className="h-4 w-4" />
            {item.price.toLocaleString()}
          </div>
          <Button onClick={() => onBuy(item)} disabled={!canBuy} title={disabledTooltip}>
            {isBuying ? '處理中...' : isEquipmentAndOwned ? '已擁有' : '購買'}
          </Button>
        </CardFooter>
      </Card>
    );
};


export default function StorePage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [isBuying, setIsBuying] = useState<Record<string, boolean>>({});
  const [items, setItems] = useState<Item[]>([]);
  const [isDataLoading, setIsDataLoading] = useState(true);

  const userDocRef = useMemoFirebase(
    () => (user ? doc(firestore, `users/${user.uid}`) : null),
    [user, firestore]
  );
  const { data: userData, isLoading: isUserDataLoading, mutate } = useDoc(userDocRef);
  
  const userFactionId = userData?.factionId;

  useEffect(() => {
    async function fetchStoreItems() {
      setIsDataLoading(true);

      const CACHE_KEY = 'game_metadata_cache';
      const CACHE_TIME_KEY = 'game_metadata_time';
      const CACHE_DURATION = 1000 * 60 * 60; // 1 hour

      try {
        const cachedTime = localStorage.getItem(CACHE_TIME_KEY);
        const cachedData = localStorage.getItem(CACHE_KEY);

        if (cachedData && cachedTime && (Date.now() - parseInt(cachedTime)) < CACHE_DURATION) {
          const parsedData = JSON.parse(cachedData);
          setItems(parsedData.items || []);
          setIsDataLoading(false);
          return;
        }
      } catch (error) {
        console.warn("Could not read from localStorage", error);
      }

      const { data, error } = await getGameData();
      if(error) {
        toast({ variant: 'destructive', title: '錯誤', description: `無法載入商店資料: ${error}`});
        setIsDataLoading(false);
        return;
      }
      if (data) {
          setItems(data.items || []);
          try {
            localStorage.setItem(CACHE_KEY, JSON.stringify({ items: data.items, titles: data.titles }));
            localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
          } catch(error) {
            console.warn("Could not write to localStorage", error);
          }
      }
      setIsDataLoading(false);
    }

    fetchStoreItems();
  }, [toast]);
  
  const publishedItems = useMemo(() => {
    if (!userFactionId) return [];
    // A user should see items for their faction, and also common items.
    return items.filter(item => item.isPublished && (item.factionId === userFactionId || item.factionId === 'common'));
  }, [items, userFactionId]);


  const handleBuy = async (item: Item) => {
    if (!user || !userData) {
      toast({ variant: 'destructive', title: '請先登入' });
      return;
    }

    setIsBuying(prev => ({...prev, [item.id]: true}));
    try {
      const result = await buyItem({ userId: user.uid, itemId: item.id });
      if (result.error) {
        throw new Error(result.error);
      }
      toast({ title: '購買成功！', description: `「${item.name}」已加入您的背包。`});
      
      if (result.unlockedTitles && result.unlockedTitles.length > 0) {
        toast({
          title: '稱號解鎖！',
          description: `獲得稱號：${result.unlockedTitles.join(', ')}`,
        });
      }
      
      mutate();
    } catch(error: any) {
      toast({ variant: 'destructive', title: '購買失敗', description: error.message });
    } finally {
      setIsBuying(prev => ({...prev, [item.id]: false}));
    }
  }

  const isLoading = isUserLoading || isUserDataLoading || isDataLoading;

  const renderContent = (filteredItems: Item[]) => {
    if (isLoading) {
      return (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i}>
              <CardHeader>
                <Skeleton className="aspect-square w-full mb-4"/>
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardHeader>
              <CardContent className="flex-grow"></CardContent>
              <CardFooter className="flex justify-between items-center">
                <Skeleton className="h-8 w-20" />
                <Skeleton className="h-10 w-24" />
              </CardFooter>
            </Card>
          ))}
        </div>
      );
    }

    if (!filteredItems || filteredItems.length === 0) {
      return (
        <div className="text-center text-muted-foreground py-16">
          <h3 className="text-xl font-semibold">這個分類沒有商品</h3>
          <p>您所屬的陣營目前沒有任何上架的商品。</p>
        </div>
      );
    }
    
    return (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
            {userData && filteredItems.map((item) => (
                <ItemCard 
                    key={item.id}
                    item={item} 
                    userData={userData} 
                    onBuy={handleBuy} 
                    isBuying={isBuying[item.id] || false}
                />
            ))}
        </div>
    );
  };
  
  const equipmentItems = publishedItems?.filter(item => item.itemTypeId === 'equipment') || [];
  const consumableItems = publishedItems?.filter(item => item.itemTypeId === 'consumable') || [];
  const specialItems = publishedItems?.filter(item => item.itemTypeId === 'special') || [];

  return (
    <Tabs defaultValue="equipment" className="w-full">
        <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="equipment">{itemTypeTranslations.equipment}</TabsTrigger>
            <TabsTrigger value="consumable">{itemTypeTranslations.consumable}</TabsTrigger>
            <TabsTrigger value="special">{itemTypeTranslations.special}</TabsTrigger>
        </TabsList>
        <TabsContent value="equipment" className="mt-6">
            {renderContent(equipmentItems)}
        </TabsContent>
        <TabsContent value="consumable" className="mt-6">
            {renderContent(consumableItems)}
        </TabsContent>
        <TabsContent value="special" className="mt-6">
            {renderContent(specialItems)}
        </TabsContent>
    </Tabs>
  );
}
