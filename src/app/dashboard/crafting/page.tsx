
'use client';

import { useState, useMemo, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { useToast } from '@/hooks/use-toast';
import { useUser, useFirestore, useDoc, useMemoFirebase } from '@/firebase';
import { doc, collection, query as firestoreQuery, where, limit, getDocs, getDoc } from 'firebase/firestore';
import type { Item, CraftRecipe, AttributeEffect, CombatEffect } from '@/lib/types';
import { craftItem } from '@/app/actions/craft-item';
import { getGameData } from '@/app/actions/get-game-data';
import { Skeleton } from '@/components/ui/skeleton';
import { ArrowRight, Hammer, Plus } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const formSchema = z.object({
  baseItemId: z.string({ required_error: '請選擇一個基底裝備' }),
  materialItemId: z.string({ required_error: '請選擇一個合成材料' }),
  targetItemId: z.string({ required_error: '請選擇合成目標' }),
});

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


function RecipeTable({ recipes, itemsById }: { recipes: CraftRecipe[]; itemsById: Map<string, Item>}) {
  return (
     <Card>
      <CardHeader>
        <CardTitle>合成配方參考</CardTitle>
        <CardDescription>瀏覽不同陣營的公開合成配方。</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>產物</TableHead>
              <TableHead>產物效果</TableHead>
              <TableHead>合成公式</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {recipes.length > 0 ? recipes.map(recipe => {
              const resultItem = itemsById.get(recipe.resultItemId);
              const effects = resultItem?.effects?.map(formatEffect).join(', ') || '無效果';
              return (
                 <TableRow key={recipe.id}>
                    <TableCell className="font-medium">{resultItem?.name || '未知物品'}</TableCell>
                    <TableCell>
                        <TooltipProvider>
                            <Tooltip>
                                <TooltipTrigger>
                                    <span className="text-xs text-muted-foreground truncate block max-w-[150px]">{effects}</span>
                                </TooltipTrigger>
                                <TooltipContent>
                                    <p>{effects}</p>
                                </TooltipContent>
                            </Tooltip>
                        </TooltipProvider>
                    </TableCell>
                    <TableCell>
                    <div className="flex items-center gap-2 text-sm">
                        <span>{itemsById.get(recipe.baseItemId)?.name || '未知物品'}</span>
                        <Plus className="h-4 w-4 text-muted-foreground" />
                        <span>{itemsById.get(recipe.materialItemId)?.name || '未知物品'}</span>
                    </div>
                    </TableCell>
                </TableRow>
              )
            }) : (
              <TableRow key="no-recipes-row">
                <TableCell colSpan={3} className="text-center h-24">此分類目前沒有可用的合成配方</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

export default function CraftingPage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [staticData, setStaticData] = useState<{ items: Item[]; craftRecipes: CraftRecipe[] } | null>(null);
  const [isStaticDataLoading, setIsStaticDataLoading] = useState(true);
  const [activeFactionTab, setActiveFactionTab] = useState('yelu');

  const [isSystemLocked, setIsSystemLocked] = useState(false);
  const [lockMessage, setLockMessage] = useState('');

  useEffect(() => {
    async function checkLock() {
        if (!firestore) return;
        
        const q = firestoreQuery(collection(firestore, 'combatEncounters'), where('status', '==', 'active'), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
            setIsSystemLocked(true);
            setLockMessage('⚠️ 共鬥警報：工坊已暫停運作，請全體人員支援戰場！');
            return;
        }

        const settingRef = doc(firestore, 'system_settings', 'general');
        const settingSnap = await getDoc(settingRef);
        if (settingSnap.exists() && (settingSnap.data().isCraftingLocked || settingSnap.data().isMissionSubmissionLocked)) {
             setIsSystemLocked(true);
             setLockMessage(settingSnap.data().lockReason || '系統維護中');
        } else {
            setIsSystemLocked(false);
            setLockMessage('');
        }
    }
    checkLock();
  }, [firestore]);

  const userDocRef = useMemoFirebase(
    () => (user ? doc(firestore, `users/${user.uid}`) : null),
    [user, firestore]
  );
  const { data: userData, isLoading: isUserDataLoading, mutate: mutateUser } = useDoc(userDocRef);
  
  useEffect(() => {
    async function fetchGameData() {
      setIsStaticDataLoading(true);

      const CACHE_KEY = 'crafting_data_cache';
      const CACHE_TIME_KEY = 'crafting_data_time';
      const CACHE_DURATION = 1000 * 60 * 60; // 1 hour

      try {
        const cachedTime = localStorage.getItem(CACHE_TIME_KEY);
        const cachedData = localStorage.getItem(CACHE_KEY);

        if (cachedData && cachedTime && (Date.now() - parseInt(cachedTime)) < CACHE_DURATION) {
          setStaticData(JSON.parse(cachedData));
          setIsStaticDataLoading(false);
          return;
        }
      } catch (e) {
        console.warn("Could not read from crafting cache", e);
      }
      
      const { data, error } = await getGameData();
      if (error) {
        toast({ variant: 'destructive', title: '錯誤', description: `無法載入遊戲資料: ${error}` });
      } else if (data) {
        const fetchedData = { items: data.items, craftRecipes: data.craftRecipes };
        setStaticData(fetchedData);
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(fetchedData));
            localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
        } catch (e) {
            console.warn("Could not write to crafting cache", e);
        }
      }
      setIsStaticDataLoading(false);
    }
    fetchGameData();
  }, [toast]);
  
  const allItems = staticData?.items || [];
  
  const itemsById = useMemo(() => {
    return new Map(allItems.map(item => [item.id, item]));
  }, [allItems]);

  const recipes = useMemo(() => {
    if (!staticData) return [];
    
    return staticData.craftRecipes.filter(r => {
        if (!r.isPublished) return false;
        const resultItem = itemsById.get(r.resultItemId);
        if (!resultItem) return false;
        
        return resultItem.factionId === activeFactionTab;
    });

  }, [staticData, itemsById, activeFactionTab]);


  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
  });
  
  const selectedBaseId = form.watch('baseItemId');
  const selectedMaterialId = form.watch('materialItemId');

  const { ownedEquipment, ownedSpecialItems } = useMemo(() => {
    if (!userData?.items || allItems.length === 0 || !staticData?.craftRecipes) {
      return { ownedEquipment: [], ownedSpecialItems: [] };
    }

    // Get all unique material IDs from published recipes
    const validMaterialIds = new Set(
        staticData.craftRecipes
            .filter(r => r.isPublished)
            .map(recipe => recipe.materialItemId)
    );

    const inventory = userData.items;
    const equipment = allItems.filter(item => inventory.includes(item.id) && item.itemTypeId === 'equipment' && item.isPublished);
    
    // Filter special items based on whether they are part of a published recipe
    const special = allItems.filter(item => 
        inventory.includes(item.id) && 
        item.itemTypeId === 'special' &&
        validMaterialIds.has(item.id)
    );

    return { ownedEquipment: equipment, ownedSpecialItems: special };
  }, [userData, allItems, staticData]);

  const targettableItems = useMemo(() => {
    if (!staticData || !selectedBaseId || !selectedMaterialId) return [];
    
    const matchingRecipes = staticData.craftRecipes.filter(r => r.baseItemId === selectedBaseId && r.materialItemId === selectedMaterialId);
    if (matchingRecipes.length === 0) return [];
    
    const userItems = userData?.items || [];

    const targetItems = matchingRecipes
      .map(recipe => itemsById.get(recipe.resultItemId))
      .filter((item): item is Item => {
          if (!item) return false;
          // Filter out equipment the user already owns
          if (item.itemTypeId === 'equipment') {
              return !userItems.includes(item.id);
          }
          return true; // Allow crafting non-equipment items (though recipes are usually for equipment)
      });

    return targetItems;
  }, [staticData, selectedBaseId, selectedMaterialId, itemsById, userData?.items]);
  
  useEffect(() => {
    const newTargetId = targettableItems[0]?.id || '';
    if (form.getValues('targetItemId') !== newTargetId) {
      form.setValue('targetItemId', newTargetId, { shouldValidate: true });
    }
  }, [targettableItems, form]);


  const onSubmit = async (values: z.infer<typeof formSchema>) => {
    if (!user) {
      toast({ variant: 'destructive', title: '錯誤', description: '您必須登入才能合成裝備。' });
      return;
    }
    try {
      const result = await craftItem({
        userId: user.uid,
        ...values
      });
      if (result.error) throw new Error(result.error);
      toast({ title: '合成成功！', description: '新裝備已加入您的背包。' });
      mutateUser();
      form.reset();
    } catch (error: any) {
      toast({ variant: 'destructive', title: '合成失敗', description: error.message });
    }
  };

  const isLoading = isUserLoading || isUserDataLoading || isStaticDataLoading;

  if (isLoading) {
    return (
      <div className="w-full space-y-6">
          <Card>
              <CardHeader>
              <Skeleton className="h-8 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
              </CardHeader>
              <CardContent className="space-y-8">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
              </CardContent>
          </Card>
          <Card>
              <CardHeader>
                  <Skeleton className="h-6 w-3/4" />
              </CardHeader>
              <CardContent>
                  <Skeleton className="h-40 w-full" />
              </CardContent>
          </Card>
      </div>
    )
  }

  return (
    <div className="w-full space-y-6">
      {isSystemLocked && (
          <Card className="border-destructive/50 bg-destructive/10">
              <CardHeader>
                  <CardTitle className="text-destructive flex items-center gap-2">
                      <Hammer className="h-5 w-5" /> 工坊暫停開放
                  </CardTitle>
                  <CardDescription className="text-destructive/90 font-bold">
                      {lockMessage}
                  </CardDescription>
              </CardHeader>
          </Card>
      )}
      <Card className={cn(isSystemLocked && "opacity-50 pointer-events-none")}> 
        <CardHeader>
          <CardTitle className="font-headline flex items-center gap-2"><Hammer /> 裝備合成</CardTitle>
          <CardDescription>
            選擇一件裝備作為基底，並加入特殊材料來合成全新的強力裝備。
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
              <FormField
                control={form.control}
                name="baseItemId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>1. 選擇基底裝備</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="選擇您擁有的裝備..." />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {ownedEquipment.length > 0 ? ownedEquipment.map(item => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.name}
                          </SelectItem>
                        )) : <SelectItem value="none" disabled>沒有可用的裝備</SelectItem>}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="materialItemId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>2. 選擇合成材料</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="選擇您擁有的特殊道具..." />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {ownedSpecialItems.length > 0 ? ownedSpecialItems.map(item => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.name}
                          </SelectItem>
                        )) : <SelectItem value="none" disabled>沒有可用的特殊道具</SelectItem>}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <div className="flex justify-center items-center">
                <ArrowRight className="h-6 w-6 text-muted-foreground" />
              </div>

              <FormField
                control={form.control}
                name="targetItemId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>3. 合成目標</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value} disabled={targettableItems.length === 0}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="選擇基底與材料後將自動顯示" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {targettableItems.length > 0 ? targettableItems.map(item => (
                            <SelectItem key={item.id} value={item.id}>
                                {item.name}
                            </SelectItem>
                        )) : <SelectItem value="none" disabled>沒有可合成的目標</SelectItem>}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              
              <Button type="submit" className="w-full" disabled={isSystemLocked || form.formState.isSubmitting || !form.getValues('targetItemId')}>
                {isSystemLocked ? '暫停服務' : form.formState.isSubmitting ? '合成中...' : '開始合成'}
              </Button>
            </form>
          </Form>
        </CardContent>
      </Card>
      
      <div className="space-y-4">
        <Tabs defaultValue="yelu" value={activeFactionTab} onValueChange={setActiveFactionTab} className="w-full">
            <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="yelu">夜鷺</TabsTrigger>
                <TabsTrigger value="association">協會</TabsTrigger>
                <TabsTrigger value="wanderer">流浪者</TabsTrigger>
            </TabsList>
        </Tabs>
        <RecipeTable recipes={recipes} itemsById={itemsById} />
      </div>
    </div>
  );
}

    
