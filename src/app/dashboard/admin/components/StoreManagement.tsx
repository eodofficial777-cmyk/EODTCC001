'use client';
import { useState, useMemo, useEffect } from 'react';
import Image from 'next/image';
import { useToast } from '@/hooks/use-toast';
import { updateItem } from '@/app/actions/update-item';
import { useStorage } from '@/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';

import type { Item, CombatEffect, CombatEffectType, AttributeEffect, Title } from '@/lib/types';
import { FACTIONS, RACES } from '@/lib/game-data';

import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
  DialogClose,
} from '@/components/ui/dialog';
import { Plus, X, Edit, Trash2 } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';


const combatEffectOptions: { value: CombatEffectType; label: string }[] = [
    { value: 'HEAL', label: '恢復HP' },
    { value: 'COST', label: '消耗HP' },
    { value: 'ATK_BUFF', label: '攻擊力增加 (倍率)' },
    { value: 'ATK_DEBUFF', label: '攻擊力減少 (倍率)' },
    { value: 'DEF_BUFF', label: '防禦力增加 (倍率)' },
    { value: 'DEF_DEBUFF', label: '防禦力減少 (倍率)' },
    { value: 'DIRECT_DMG', label: '直接傷害' },
    { value: 'CHANCE_DMG', label: '機率傷害' },
];

const itemTypeTranslations: { [key: string]: string } = {
  equipment: '裝備',
  consumable: '戰鬥道具',
  special: '特殊道具',
  stat_boost: '能力提升'
};

function formatEffect(effect: AttributeEffect | CombatEffect): string {
    if ('attribute' in effect) {
      const attrEffect = effect as AttributeEffect;
      const { attribute, operator, value } = attrEffect;
      const attrUpper = attribute.toUpperCase();

      if (operator === '*') {
        const valNum = Number(value);
        if (isNaN(valNum)) return `無效倍率`;
        
        const percent = Math.round((valNum - 1) * 100);
        const sign = percent >= 0 ? '+' : '';
        return `${attrUpper} ${sign}${percent}%`;
      }
      
      if (operator === '+') {
         return `${attrUpper} +${value}`;
      }
      
      if (operator === 'd') {
         return `${attrUpper} +${value}`;
      }
    }

    const combatEffect = effect as CombatEffect;
    const typeLabel = combatEffectOptions.find(t => t.value === combatEffect.effectType)?.label || combatEffect.effectType;
    if (combatEffect.effectType === 'CHANCE_DMG') {
        return `${combatEffect.probability}%機率造成 ${combatEffect.value} 傷害`;
    }
    if (combatEffect.duration) {
        return `${typeLabel}: ${combatEffect.value}, 持續 ${combatEffect.duration} 回合`;
    }
    return `${typeLabel}: ${combatEffect.value}`;
}

function ItemEditor({
  item,
  allTitles,
  onSave,
  onCancel,
  isSaving,
}: {
  item: Partial<Item>;
  allTitles: Title[];
  onSave: (item: Partial<Item>) => void;
  onCancel: () => void;
  isSaving: boolean;
}) {
  const { toast } = useToast();
  const storage = useStorage();
  const [editedItem, setEditedItem] = useState<Partial<Item>>(item);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageSource, setImageSource] = useState<'url' | 'upload'>('url');
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    setEditedItem(prev => ({ ...prev, effects: prev.effects || [] }));
  }, []);

  const handleSave = async () => {
    if (!editedItem.name || !editedItem.id) {
      toast({variant: 'destructive', title: '錯誤', description: 'ID 和名稱為必填項目'});
      return;
    }

    let finalItemData = { ...editedItem };

    if (imageSource === 'upload' && imageFile) {
        setIsUploading(true);
        try {
            const filePath = `items/${finalItemData.id}/${imageFile.name}`;
            const fileRef = ref(storage, filePath);
            await uploadBytes(fileRef, imageFile);
            finalItemData.imageUrl = await getDownloadURL(fileRef);
        } catch (error: any) {
            toast({ variant: 'destructive', title: '圖片上傳失敗', description: error.message });
            setIsUploading(false);
            return;
        }
        setIsUploading(false);
    }
    
    onSave(finalItemData);
  };

  const handleEffectChange = (index: number, field: keyof (AttributeEffect | CombatEffect), value: any) => {
    setEditedItem(prev => {
        const newEffects = (prev.effects || []).map((eff, i) => {
            if (i === index) {
                const updatedEffect = { ...eff, [field]: value };
                if (field === 'effectType') {
                    delete (updatedEffect as Partial<CombatEffect>).probability;
                    delete (updatedEffect as Partial<CombatEffect>).duration;
                    if (value === 'CHANCE_DMG') {
                        (updatedEffect as Partial<CombatEffect>).probability = 100;
                    }
                }
                if (field === 'attribute' && prev.itemTypeId === 'stat_boost') {
                  (updatedEffect as AttributeEffect).operator = '+';
                }
                return updatedEffect;
            }
            return eff;
        });
        return { ...prev, effects: newEffects };
    });
  };

  const addEffect = () => {
    setEditedItem(prev => {
        const isAttributeBased = prev.itemTypeId === 'equipment' || prev.itemTypeId === 'stat_boost';
        const newEffect: CombatEffect | AttributeEffect = isAttributeBased
        ? { attribute: 'atk', operator: '+', value: 0 }
        : { effectType: 'HEAL', value: 0 };
        return ({ ...prev, effects: [...(prev.effects || []), newEffect] })
    });
  };

  const removeEffect = (index: number) => {
    setEditedItem(prev => ({...prev, effects: prev.effects?.filter((_, i) => i !== index)}));
  };
  
  const getValueHelperText = (type?: CombatEffectType) => {
    switch(type) {
        case 'ATK_BUFF':
        case 'ATK_DEBUFF':
        case 'DEF_BUFF':
        case 'DEF_DEBUFF':
            return "請輸入百分比數值，例如 50 代表 50%";
        case 'HEAL':
        case 'COST':
        case 'DIRECT_DMG':
        case 'CHANCE_DMG':
            return "請輸入整數數值";
        default:
            return "請輸入數值";
    }
  }


  return (
    <Card className="mt-4 bg-muted/30">
      <CardHeader>
        <CardTitle>{item.id ? '編輯道具' : '新增道具'}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="item-id">ID (英文，不可重複)</Label>
          <Input id="item-id" value={editedItem.id || ''} onChange={e => setEditedItem(prev => ({ ...prev, id: e.target.value }))} disabled={!!item.id} placeholder="例如：potion-1" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-name">名稱</Label>
          <Input id="item-name" value={editedItem.name || ''} onChange={e => setEditedItem(prev => ({ ...prev, name: e.target.value }))} placeholder="例如：回復藥水" />
        </div>
        
        <div className="md:col-span-2 space-y-2">
            <Label htmlFor="item-imageUrl">圖片</Label>
             <Tabs value={imageSource} onValueChange={(v) => setImageSource(v as any)} className="w-full">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="url">圖片網址</TabsTrigger>
                <TabsTrigger value="upload">上傳檔案</TabsTrigger>
              </TabsList>
              <TabsContent value="url" className="mt-2">
                 <Input 
                    value={editedItem.imageUrl || ''} 
                    onChange={e => setEditedItem(prev => ({...prev, imageUrl: e.target.value }))}
                    placeholder="https://images.plurk.com/..."
                  />
              </TabsContent>
              <TabsContent value="upload" className="mt-2">
                 <Input 
                    type="file" 
                    accept="image/*" 
                    onChange={e => setImageFile(e.target.files?.[0] || null)}
                  />
              </TabsContent>
            </Tabs>
        </div>

         <div className="md:col-span-2 space-y-2">
            <Label htmlFor="item-desc">描述</Label>
            <Input id="item-desc" value={editedItem.description || ''} onChange={e => setEditedItem(prev => ({...prev, description: e.target.value }))} placeholder="道具的說明文字"/>
        </div>
        
        <div className="space-y-2">
          <Label htmlFor="item-type">類型</Label>
          <Select value={editedItem.itemTypeId} onValueChange={(value) => setEditedItem(prev => ({ ...prev, itemTypeId: value as Item['itemTypeId'], effects: [] }))}>
            <SelectTrigger id="item-type"><SelectValue placeholder="選擇類型" /></SelectTrigger>
            <SelectContent>
              {Object.entries(itemTypeTranslations).map(([id, name]) => (
                <SelectItem key={id} value={id}>{name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-price">價格</Label>
          <Input id="item-price" type="number" value={editedItem.price || 0} onChange={e => setEditedItem(prev => ({ ...prev, price: parseInt(e.target.value) || 0 }))} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-faction">陣營</Label>
          <Select value={editedItem.factionId} onValueChange={(value) => setEditedItem(prev => ({ ...prev, factionId: value }))}>
            <SelectTrigger id="item-faction"><SelectValue placeholder="選擇陣營" /></SelectTrigger>
            <SelectContent>
              {[...Object.values(FACTIONS), {id: 'common', name: '通用', color: ''}].map((faction) => (
                 <SelectItem key={faction.id} value={faction.id}>{faction.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-race">種族限制</Label>
          <Select value={editedItem.raceId} onValueChange={(value) => setEditedItem(prev => ({ ...prev, raceId: value }))}>
            <SelectTrigger id="item-race"><SelectValue placeholder="選擇種族" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">通用</SelectItem>
              {Object.values(RACES).map(r => (
                <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="md:col-span-2 space-y-4">
            <div className="flex justify-between items-center">
                <Label>效果</Label>
                <Button size="sm" variant="outline" onClick={addEffect}><Plus className="mr-2 h-4 w-4"/>新增效果</Button>
            </div>

            {(editedItem.effects || []).map((effect, index) => {
                 const isAttributeBased = editedItem.itemTypeId === 'equipment' || editedItem.itemTypeId === 'stat_boost';
                 const isStatBoostOnly = editedItem.itemTypeId === 'stat_boost';
                 const isBuffDebuff = !isAttributeBased && ['ATK_BUFF', 'DEF_BUFF', 'ATK_DEBUFF', 'DEF_DEBUFF'].includes((effect as CombatEffect).effectType);
                 return (
                    <div key={index} className="p-3 border rounded-md bg-background/50 space-y-4 relative">
                        <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-6 w-6" onClick={() => removeEffect(index)}><X className="h-4 w-4"/></Button>
                         {isAttributeBased ? (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                <Select value={(effect as AttributeEffect).attribute} onValueChange={(v) => handleEffectChange(index, 'attribute', v)}>
                                    <SelectTrigger><SelectValue placeholder="屬性"/></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="atk">ATK</SelectItem>
                                        <SelectItem value="def">DEF</SelectItem>
                                        <SelectItem value="hp">HP</SelectItem>
                                    </SelectContent>
                                </Select>
                                 <Select value={(effect as AttributeEffect).operator} onValueChange={(v) => handleEffectChange(index, 'operator', v)} disabled={isStatBoostOnly}>
                                    <SelectTrigger><SelectValue placeholder="運算子"/></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="+">加值 (+)</SelectItem>
                                        {!isStatBoostOnly && <SelectItem value="*">倍率 (*)</SelectItem>}
                                        {!isStatBoostOnly && <SelectItem value="d">骰子 (d)</SelectItem>}
                                    </SelectContent>
                                </Select>
                                <div className="space-y-1">
                                    <Input
                                      placeholder="數值"
                                      type={(effect as AttributeEffect).operator === 'd' ? 'text' : 'number'}
                                      value={
                                        (effect as AttributeEffect).operator === '*'
                                          ? Math.round((Number((effect as AttributeEffect).value) - 1) * 100)
                                          : (effect as AttributeEffect).value as string | number || ''
                                      }
                                      onChange={e => {
                                        const rawValue = e.target.value;
                                        let finalValue: number | string;
                                
                                        if ((effect as AttributeEffect).operator === '*') {
                                          if (rawValue === '') {
                                            finalValue = 1;
                                          } else {
                                            finalValue = 1 + (Number(rawValue) / 100);
                                          }
                                        } else if ((effect as AttributeEffect).operator === 'd') {
                                          finalValue = rawValue;
                                        } else {
                                          finalValue = Number(rawValue);
                                        }
                                        handleEffectChange(index, 'value', finalValue);
                                      }}
                                    />
                                    {(effect as AttributeEffect).operator === '*' && <p className="text-xs px-1 text-muted-foreground">請輸入百分比，例如 20 代表 +20%。</p>}
                                </div>
                            </div>
                        ) : (
                            <>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <Select value={(effect as CombatEffect).effectType} onValueChange={(v) => handleEffectChange(index, 'effectType', v)}>
                                        <SelectTrigger><SelectValue placeholder="效果類型" /></SelectTrigger>
                                        <SelectContent>
                                            {combatEffectOptions.map(opt => <SelectItem key={opt.value} value={opt.value}>{opt.label}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                    {(effect as CombatEffect).effectType === 'CHANCE_DMG' && (
                                        <Input type="number" placeholder="機率 (0-100)%" value={(effect as CombatEffect).probability || ''} onChange={e => handleEffectChange(index, 'probability', parseInt(e.target.value))} />
                                    )}
                                </div>
                                <div className="space-y-1">
                                    <Input
                                        placeholder="數值"
                                        type="number"
                                        value={isBuffDebuff ? (((effect as CombatEffect).value as number) || 0) * 100 : (effect as CombatEffect).value || 0}
                                        onChange={e => {
                                            const rawValue = parseFloat(e.target.value) || 0;
                                            const finalValue = isBuffDebuff ? rawValue / 100 : rawValue;
                                            handleEffectChange(index, 'value', finalValue);
                                        }}
                                    />
                                    <p className="text-xs px-1 text-muted-foreground">{getValueHelperText((effect as CombatEffect).effectType)}</p>
                                </div>
                                {['ATK_BUFF', 'DEF_BUFF', 'ATK_DEBUFF', 'DEF_DEBUFF'].includes((effect as CombatEffect).effectType) && (
                                    <Input type="number" placeholder="持續回合數 (選填)" value={(effect as CombatEffect).duration || ''} onChange={e => handleEffectChange(index, 'duration', parseInt(e.target.value) || undefined)} />
                                )}
                            </>
                        )}
                    </div>
                )
            })}
        </div>
        
        <div className="md:col-span-2 flex items-center space-x-2">
            <Checkbox id="item-usable" checked={editedItem.isUsable} onCheckedChange={checked => setEditedItem(prev => ({...prev, isUsable: !!checked}))}/>
            <Label htmlFor="item-usable" className="text-sm font-medium">可於背包中使用 (特殊道具專用)</Label>
        </div>
        
        {editedItem.itemTypeId === 'special' && (
          <div className="md:col-span-2 space-y-4 p-4 border rounded-md bg-background/50">
            <Label className="font-semibold">特殊觸發效果 (選填)</Label>
            <div className="space-y-2">
                <Label>觸發類型</Label>
                <Select
                    value={editedItem.secretTrigger?.type || 'none'}
                    onValueChange={(value) => {
                        if (value === 'none') {
                            const { secretTrigger, ...rest } = editedItem;
                            setEditedItem(rest);
                        } else {
                            setEditedItem(prev => ({
                                ...prev,
                                secretTrigger: {
                                    type: value as 'usage_count' | 'reveal_message',
                                },
                            }));
                        }
                    }}
                >
                    <SelectTrigger>
                        <SelectValue placeholder="無" />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="none">無</SelectItem>
                        <SelectItem value="reveal_message">顯示秘密訊息</SelectItem>
                        <SelectItem value="usage_count">計次觸發</SelectItem>
                    </SelectContent>
                </Select>
            </div>

            {editedItem.secretTrigger?.type === 'reveal_message' && (
                <div className="space-y-2">
                    <Label>秘密訊息內容</Label>
                    <Textarea
                        placeholder="在這裡輸入您想顯示的多行文章..."
                        value={editedItem.secretTrigger.successMessage || ''}
                        onChange={(e) => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger, successMessage: e.target.value } as any }))}
                        rows={5}
                    />
                    <div className="flex items-center space-x-2 pt-2">
                        <Checkbox
                            id="consume-on-trigger"
                            checked={editedItem.secretTrigger.consumeOnTrigger || false}
                            onCheckedChange={(checked) => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger, consumeOnTrigger: !!checked } as any }))}
                        />
                        <Label htmlFor="consume-on-trigger">觸發後消耗此道具</Label>
                    </div>
                </div>
            )}
            
            {editedItem.secretTrigger?.type === 'usage_count' && (
                <div className="space-y-3">
                    <div className="space-y-2">
                        <Label>觸發門檻 (次數)</Label>
                        <Input
                            type="number"
                            value={editedItem.secretTrigger.threshold || 1}
                            onChange={e => setEditedItem(prev => ({...prev, secretTrigger: {...prev.secretTrigger, threshold: parseInt(e.target.value) || 1} as any}))}
                        />
                    </div>
                    <div className="space-y-2">
                        <Label>獎勵稱號</Label>
                        <Select
                            value={editedItem.secretTrigger.awardTitleId || 'none'}
                            onValueChange={v => setEditedItem(prev => ({...prev, secretTrigger: {...prev.secretTrigger, awardTitleId: v === 'none' ? undefined : v} as any}))}
                        >
                            <SelectTrigger><SelectValue placeholder="無"/></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="none">無</SelectItem>
                                {allTitles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    </div>
                    <div className="space-y-2">
                        <Label>計數器鍵值 (選填)</Label>
                        <Input
                            placeholder="預設為道具ID"
                            value={editedItem.secretTrigger.counterKey || ''}
                            onChange={e => setEditedItem(prev => ({...prev, secretTrigger: {...prev.secretTrigger, counterKey: e.target.value} as any}))}
                        />
                    </div>
                </div>
            )}
          </div>
        )}

        <div className="md:col-span-2 flex items-center space-x-2">
            <Checkbox id="item-published" checked={editedItem.isPublished} onCheckedChange={checked => setEditedItem(prev => ({...prev, isPublished: !!checked}))}/>
            <Label htmlFor="item-published" className="text-sm font-medium">上架於陣營商店</Label>
        </div>
      </CardContent>
      <CardFooter className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>取消</Button>
        <Button onClick={handleSave} disabled={isSaving || isUploading}>
            {isUploading ? "上傳中..." : isSaving ? "儲存中..." : "儲存"}
        </Button>
      </CardFooter>
    </Card>
  );
}


export default function StoreManagement({
  items,
  allTitles,
  onItemUpdated,
  isLoading,
}: {
  items: Item[];
  allTitles: Title[];
  onItemUpdated: () => void;
  isLoading: boolean;
}) {
    const { toast } = useToast();
    const [isSaving, setIsSaving] = useState(false);
    const [editingItem, setEditingItem] = useState<Partial<Item> | null>(null);
    const [activeFactionTab, setActiveFactionTab] = useState<string>('yelu');

    const handleSave = async (itemData: Partial<Item> & { _delete?: boolean }) => {
        setIsSaving(true);
        try {
            const result = await updateItem(itemData);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '道具已儲存。' });
            setEditingItem(null);
            onItemUpdated();
        } catch (error: any) {
            toast({ variant: 'destructive', title: '儲存失败', description: error.message });
        } finally {
            setIsSaving(false);
        }
    };

    const itemGroups = useMemo(() => {
        if (!items) return [];

        const filteredItems = items.filter(item => item.factionId === activeFactionTab);
        
        const grouped: { typeId: string; typeName: string; items: Item[] }[] = [];

        for (const typeId in itemTypeTranslations) {
            const typeName = itemTypeTranslations[typeId as keyof typeof itemTypeTranslations];
            const itemsOfType = filteredItems.filter(item => item.itemTypeId === typeId);
            
            if (itemsOfType.length > 0) {
                grouped.push({
                    typeId,
                    typeName,
                    items: itemsOfType
                });
            }
        }
        return grouped;

    }, [items, activeFactionTab]);
    
    return (
        <div>
            <div className="flex justify-between items-center mb-4">
                <div>
                    <h3 className="text-lg font-semibold">商店道具管理</h3>
                    <p className="text-muted-foreground mt-1 text-sm">新增、編輯和上下架商店中的商品。</p>
                </div>
                <Button onClick={() => setEditingItem({ isPublished: true, effects: [], factionId: activeFactionTab })} disabled={!!editingItem}>新增道具</Button>
            </div>
            
            <Tabs value={activeFactionTab} onValueChange={setActiveFactionTab} className="w-full">
                <TabsList className="grid w-full grid-cols-4">
                    {Object.values(FACTIONS).map(f => (
                        <TabsTrigger key={f.id} value={f.id}>{f.name}</TabsTrigger>
                    ))}
                     <TabsTrigger value="common">通用</TabsTrigger>
                </TabsList>
            </Tabs>

            {editingItem && (
                <ItemEditor 
                    item={editingItem}
                    allTitles={allTitles}
                    onSave={handleSave}
                    onCancel={() => setEditingItem(null)}
                    isSaving={isSaving}
                />
            )}

            <div className="mt-4 space-y-6">
                {isLoading ? (
                    Array.from({ length: 2 }).map((_, i) => (
                        <div key={i}>
                            <Skeleton className="h-8 w-1/3 mb-4" />
                            <Skeleton className="h-32 w-full" />
                        </div>
                    ))
                ) : itemGroups.length === 0 ? (
                    <div className="text-center h-48 text-muted-foreground flex items-center justify-center">此陣營尚無任何道具</div>
                ) : (
                    itemGroups.map(group => (
                        <div key={group.typeId}>
                            <h4 className="text-xl font-semibold font-headline mb-2">{group.typeName}</h4>
                             <div className="border rounded-md">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>名稱</TableHead>
                                            <TableHead>效果</TableHead>
                                            <TableHead>價格</TableHead>
                                            <TableHead>狀態</TableHead>
                                            <TableHead>操作</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {group.items.map(item => (
                                             <TableRow key={item.id}>
                                                <TableCell className="font-medium">{item.name}</TableCell>
                                                <TableCell className="text-xs max-w-[200px] truncate">{item.effects?.map(formatEffect).join(', ') || '無'}</TableCell>
                                                <TableCell>{item.price}</TableCell>
                                                <TableCell>
                                                    <span className={item.isPublished ? 'text-green-500' : 'text-red-500'}>
                                                        {item.isPublished ? '已上架' : '未上架'}
                                                    </span>
                                                </TableCell>
                                                <TableCell className="space-x-2">
                                                    <Button variant="ghost" size="icon" onClick={() => setEditingItem(item)}><Edit className="h-4 w-4"/></Button>
                                                    <Dialog>
                                                        <DialogTrigger asChild>
                                                            <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4"/></Button>
                                                        </DialogTrigger>
                                                        <DialogContent>
                                                            <DialogHeader>
                                                                <DialogTitle>確認刪除</DialogTitle>
                                                                <DialogDescription>您確定要刪除「{item.name}」嗎？</DialogDescription>
                                                            </DialogHeader>
                                                            <DialogFooter>
                                                                <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
                                                                <Button variant="destructive" onClick={() => handleSave({...item, _delete: true})}>刪除</Button>
                                                            </DialogFooter>
                                                        </DialogContent>
                                                    </Dialog>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                             </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
