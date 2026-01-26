'use client';
import { useState, useMemo, useEffect } from 'react';
import Image from 'next/image';
import { useToast } from '@/hooks/use-toast';
import { updateItem } from '@/app/actions/update-item';
import { useStorage } from '@/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';

import type { Item, Title, AttributeEffect, TriggeredEffect, SecretTrigger, SecretTriggerType } from '@/lib/types';
import { FACTIONS, RACES } from '@/lib/game-data';

import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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


const itemTypeTranslations: { [key: string]: string } = {
  equipment: '裝備',
  consumable: '戰鬥道具',
  special: '特殊道具',
  stat_boost: '能力提升'
};

function formatEffect(effect: AttributeEffect | TriggeredEffect): string {
    if ('attribute' in effect) { // AttributeEffect
        const op = effect.operator === 'd' ? `${effect.value}` : `${effect.operator} ${effect.value}`;
        return `${effect.attribute.toUpperCase()} ${op}`;
    }
    // TriggeredEffect
    let desc = `${effect.probability}%機率`;
    switch(effect.effectType) {
        case 'hp_recovery':
            desc += `恢復 ${effect.value} 點 HP`;
            break;
        case 'damage_enemy':
            desc += `造成 ${effect.value} 點傷害`;
            break;
        case 'atk_buff':
            desc += `提升攻擊力 ${Number(effect.value) * 100}%`;
            break;
        case 'def_buff':
            desc += `提升防禦力 ${Number(effect.value) * 100}%`;
            break;
        case 'hp_cost':
            desc += `消耗 ${effect.value} 點 HP`;
            break;
    }
    if (effect.duration) {
        desc += `，持續 ${effect.duration} 回合`;
    }
    return desc;
}

function ItemEditor({
  item,
  onSave,
  onCancel,
  isSaving,
  titles,
}: {
  item: Partial<Item>;
  onSave: (item: Partial<Item>) => void;
  onCancel: () => void;
  isSaving: boolean;
  titles: Title[];
}) {
  const { toast } = useToast();
  const storage = useStorage();
  const [editedItem, setEditedItem] = useState<Partial<Item>>(item);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageSource, setImageSource] = useState<'url' | 'upload'>('url');
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    if (!editedItem.effects) {
      setEditedItem(prev => ({ ...prev, effects: [] }));
    }
  }, [editedItem.effects]);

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
  
  const isEquipment = editedItem.itemTypeId === 'equipment';
  const isConsumable = editedItem.itemTypeId === 'consumable';
  const isStatBoost = editedItem.itemTypeId === 'stat_boost';
  const isSpecial = editedItem.itemTypeId === 'special';


  const handleEffectChange = (index: number, field: keyof AttributeEffect, value: any) => {
    setEditedItem(prev => {
        const newEffects = [...(prev.effects || [])];
        const effect = { ...newEffects[index] } as AttributeEffect;
        (effect as any)[field] = value;
        newEffects[index] = effect;
        return { ...prev, effects: newEffects };
    });
  };
  
  const handleTriggeredEffectChange = (index: number, field: keyof TriggeredEffect, value: any) => {
    setEditedItem(prev => {
        const newEffects = [...(prev.effects || [])];
        const effect = { ...newEffects[index] } as TriggeredEffect;
        (effect as any)[field] = value;
        newEffects[index] = effect;
        return { ...prev, effects: newEffects };
    });
  };

  const addEffect = () => {
    let newEffect: AttributeEffect | TriggeredEffect;
    if (isEquipment || isStatBoost) {
        newEffect = { attribute: 'atk', operator: '+', value: 0 };
    } else if (isConsumable) {
        newEffect = { trigger: 'on_use', probability: 100, effectType: 'hp_recovery', value: 0 };
    } else {
        return;
    }
    setEditedItem(prev => ({ ...prev, effects: [...(prev.effects || []), newEffect] }));
  };

  const removeEffect = (index: number) => {
    setEditedItem(prev => ({...prev, effects: prev.effects?.filter((_, i) => i !== index)}));
  };

  return (
    <Card className="mt-4 bg-muted/30">
      <CardHeader>
        <CardTitle>{item.id ? '編輯道具' : '新增道具'}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Basic Info */}
        <div className="space-y-2">
          <Label htmlFor="item-id">ID (英文，不可重複)</Label>
          <Input id="item-id" value={editedItem.id || ''} onChange={e => setEditedItem({ ...editedItem, id: e.target.value })} disabled={!!item.id} placeholder="例如：potion-1" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-name">名稱</Label>
          <Input id="item-name" value={editedItem.name || ''} onChange={e => setEditedItem({ ...editedItem, name: e.target.value })} placeholder="例如：回復藥水" />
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
                    onChange={e => setEditedItem({...editedItem, imageUrl: e.target.value })}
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
            <Input id="item-desc" value={editedItem.description || ''} onChange={e => setEditedItem({...editedItem, description: e.target.value })} placeholder="道具的說明文字"/>
        </div>
        
        {/* Categorization and Price */}
        <div className="space-y-2">
          <Label htmlFor="item-type">類型</Label>
          <Select value={editedItem.itemTypeId} onValueChange={(value) => setEditedItem({ ...editedItem, itemTypeId: value as Item['itemTypeId'], effects: [] })}>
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
          <Input id="item-price" type="number" value={editedItem.price || 0} onChange={e => setEditedItem({ ...editedItem, price: parseInt(e.target.value) || 0 })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-faction">陣營</Label>
          <Select value={editedItem.factionId} onValueChange={(value) => setEditedItem({ ...editedItem, factionId: value })}>
            <SelectTrigger id="item-faction"><SelectValue placeholder="選擇陣營" /></SelectTrigger>
            <SelectContent>
              {[...Object.values(FACTIONS), {id: 'common', name: '通用'}].map((faction) => (
                 <SelectItem key={faction.id} value={faction.id}>{faction.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="item-race">種族限制</Label>
          <Select value={editedItem.raceId} onValueChange={(value) => setEditedItem({ ...editedItem, raceId: value })}>
            <SelectTrigger id="item-race"><SelectValue placeholder="選擇種族" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">通用</SelectItem>
              {Object.values(RACES).map(r => (
                <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Effects Editor */}
        <div className="md:col-span-2 space-y-4">
            {!isSpecial && (
                 <div className="flex justify-between items-center">
                    <Label>效果</Label>
                    <Button size="sm" variant="outline" onClick={addEffect}><Plus className="mr-2 h-4 w-4"/>新增效果</Button>
                </div>
            )}

            {(editedItem.effects || []).map((effect, index) => (
                <div key={index} className="p-3 border rounded-md bg-background/50 space-y-4 relative">
                    <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-6 w-6" onClick={() => removeEffect(index)}><X className="h-4 w-4"/></Button>
                   
                    {(isEquipment || isStatBoost) && 'attribute' in effect && (
                        <div className="grid grid-cols-3 gap-2">
                            <Select value={effect.attribute} onValueChange={v => handleEffectChange(index, 'attribute', v)}>
                                <SelectTrigger><SelectValue/></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="atk">ATK</SelectItem>
                                    <SelectItem value="def">DEF</SelectItem>
                                    <SelectItem value="hp">HP</SelectItem>
                                </SelectContent>
                            </Select>
                             <Select value={effect.operator} onValueChange={v => handleEffectChange(index, 'operator', v)}>
                                <SelectTrigger><SelectValue/></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="+">+</SelectItem>
                                    <SelectItem value="*">*</SelectItem>
                                    <SelectItem value="d">d (骰)</SelectItem>
                                </SelectContent>
                            </Select>
                            <Input
                                placeholder="數值或 1d6"
                                value={effect.value}
                                onChange={e => handleEffectChange(index, 'value', e.target.value)}
                            />
                        </div>
                    )}

                    {isConsumable && 'trigger' in effect && (
                         <div className="space-y-3">
                           <div className="grid grid-cols-3 gap-2">
                             <Select value={effect.effectType} onValueChange={v => handleTriggeredEffectChange(index, 'effectType', v)}>
                                <SelectTrigger><SelectValue placeholder="效果類型"/></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="hp_recovery">恢復HP</SelectItem>
                                    <SelectItem value="damage_enemy">造成傷害</SelectItem>
                                    <SelectItem value="atk_buff">攻擊加成</SelectItem>
                                    <SelectItem value="def_buff">防禦加成</SelectItem>
                                    <SelectItem value="hp_cost">扣除HP</SelectItem>
                                </SelectContent>
                            </Select>
                            <Input
                                type={effect.effectType === 'atk_buff' || effect.effectType === 'def_buff' ? 'text' : 'number'}
                                placeholder="數值"
                                value={effect.value}
                                onChange={e => handleTriggeredEffectChange(index, 'value', e.target.value)}
                             />
                             <Input
                                type="text"
                                placeholder="機率 (0-100)%"
                                value={effect.probability}
                                onChange={e => handleTriggeredEffectChange(index, 'probability', e.target.value)}
                             />
                           </div>
                           <Input
                                type="number"
                                placeholder="持續回合數 (選填)"
                                value={effect.duration || ''}
                                onChange={e => handleTriggeredEffectChange(index, 'duration', parseInt(e.target.value) || undefined)}
                            />
                        </div>
                    )}
                </div>
            ))}
            { isSpecial && 
                <div className="flex items-center space-x-2">
                    <Checkbox id="item-usable" checked={editedItem.isUsable} onCheckedChange={checked => setEditedItem({...editedItem, isUsable: !!checked})}/>
                    <Label htmlFor="item-usable" className="text-sm font-medium">可於背包中使用 (消耗性)</Label>
                </div>
            }
        </div>
        
        {/* Secret Trigger Section */}
        <div className="md:col-span-2 space-y-4 p-4 border rounded-lg bg-background/50">
            <div className="flex items-center justify-between">
                <Label htmlFor="secret-trigger-enabled" className="text-base font-semibold">
                    隱藏觸發條件
                </Label>
                <Checkbox
                    id="secret-trigger-enabled"
                    checked={!!editedItem.secretTrigger}
                    onCheckedChange={checked => setEditedItem({ ...editedItem, secretTrigger: checked ? { type: 'reveal_message', consumeOnTrigger: false } : undefined })}
                />
            </div>

            {editedItem.secretTrigger && (
                <div className="space-y-4 pt-4 border-t">
                    <div className="space-y-2">
                        <Label>觸發類型</Label>
                        <Select
                            value={editedItem.secretTrigger.type}
                            onValueChange={v => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger, type: v as SecretTriggerType } }))}
                        >
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="reveal_message">顯示密文</SelectItem>
                                <SelectItem value="usage_count">累積使用次數</SelectItem>
                                <SelectItem value="zero_damage">戰鬥無傷觸發</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    {editedItem.secretTrigger.type === 'reveal_message' && (
                         <div className="space-y-4">
                            <div className="space-y-2">
                                <Label>密文內容</Label>
                                <Textarea 
                                     value={editedItem.secretTrigger.successMessage || ''}
                                     onChange={e => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger!, successMessage: e.target.value } }))}
                                     placeholder="使用後對玩家顯示的文字內容..."
                                />
                            </div>
                             <div className="flex items-center space-x-2">
                                 <Checkbox
                                    id="consume-on-trigger"
                                    checked={editedItem.secretTrigger.consumeOnTrigger === true}
                                    onCheckedChange={checked => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger!, consumeOnTrigger: !!checked } }))}
                                 />
                                 <Label htmlFor="consume-on-trigger">觸發後消耗道具 (預設不消耗)</Label>
                             </div>
                         </div>
                    )}
                    {(editedItem.secretTrigger.type === 'usage_count' || editedItem.secretTrigger.type === 'zero_damage') && (
                        <div className="space-y-4">
                            <div className="space-y-2">
                                 <Label>計數器鍵值 (可選，預設為道具ID)</Label>
                                 <Input
                                    value={editedItem.secretTrigger.counterKey || ''}
                                    onChange={e => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger!, counterKey: e.target.value } }))}
                                    placeholder="例如: special_item_use_1"
                                 />
                            </div>
                            <div className="space-y-2">
                                 <Label>觸發門檻 (次數)</Label>
                                 <Input
                                    type="number"
                                    value={editedItem.secretTrigger.threshold || 1}
                                    onChange={e => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger!, threshold: parseInt(e.target.value) || 1 } }))}
                                 />
                            </div>
                            <div className="space-y-2">
                                <Label>獎勵稱號</Label>
                                <Select
                                    value={editedItem.secretTrigger.awardTitleId || ''}
                                     onValueChange={v => setEditedItem(prev => ({ ...prev, secretTrigger: { ...prev.secretTrigger!, awardTitleId: v === 'none' ? undefined : v } }))}
                                >
                                    <SelectTrigger><SelectValue placeholder="選擇稱號"/></SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="none">無</SelectItem>
                                        {titles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>


        <div className="md:col-span-2 flex items-center space-x-2">
            <Checkbox id="item-published" checked={editedItem.isPublished} onCheckedChange={checked => setEditedItem({...editedItem, isPublished: !!checked})}/>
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
  titles,
  onItemUpdated,
  isLoading,
}: {
  items: Item[];
  titles: Title[];
  onItemUpdated: (item: Partial<Item> & { _delete?: boolean }) => void;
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
            onItemUpdated(itemData);
        } catch (error: any) {
            toast({ variant: 'destructive', title: '儲存失敗', description: error.message });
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
                    onSave={handleSave}
                    onCancel={() => setEditingItem(null)}
                    isSaving={isSaving}
                    titles={titles}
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
