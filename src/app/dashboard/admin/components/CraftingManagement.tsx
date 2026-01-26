'use client';
import { useState, useMemo } from 'react';
import { useToast } from '@/hooks/use-toast';
import { updateCraftRecipe } from '@/app/actions/update-craft-recipe';
import type { Item, CraftRecipe } from '@/lib/types';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Plus, ArrowRight, Edit, Trash2 } from 'lucide-react';


function RecipeEditor({
  recipe,
  items,
  onSave,
  onCancel,
  isSaving,
}: {
  recipe: Partial<CraftRecipe>;
  items: Item[];
  onSave: (recipe: Partial<CraftRecipe>) => void;
  onCancel: () => void;
  isSaving: boolean;
}) {
  const [editedRecipe, setEditedRecipe] = useState(recipe);

  const { equipment, specialItems, targettableItems } = useMemo(() => {
    return {
      equipment: items.filter(i => i.itemTypeId === 'equipment' && i.isPublished),
      specialItems: items.filter(i => i.itemTypeId === 'special'),
      targettableItems: items.filter(i => i.itemTypeId === 'equipment' && !i.isPublished),
    };
  }, [items]);

  const handleSave = () => {
    if (!editedRecipe.id || !editedRecipe.baseItemId || !editedRecipe.materialItemId || !editedRecipe.resultItemId) {
      alert('所有欄位皆為必填');
      return;
    }
    onSave(editedRecipe);
  };

  return (
    <Card className="mt-4 bg-muted/30">
      <CardHeader>
        <CardTitle>{recipe.id ? '編輯合成配方' : '新增合成配方'}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label>ID (英文，不可重複)</Label>
          <Input 
            value={editedRecipe.id || ''} 
            onChange={e => setEditedRecipe({ ...editedRecipe, id: e.target.value })} 
            disabled={!!recipe.id} 
            placeholder="recipe-001"
          />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 items-center gap-4">
            <div className="space-y-2">
                <Label>基底裝備</Label>
                <Select value={editedRecipe.baseItemId} onValueChange={v => setEditedRecipe({...editedRecipe, baseItemId: v})}>
                    <SelectTrigger><SelectValue placeholder="選擇基底裝備"/></SelectTrigger>
                    <SelectContent>{equipment.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent>
                </Select>
            </div>
            <div className="flex justify-center"><Plus className="h-5 w-5"/></div>
            <div className="space-y-2">
                <Label>合成材料</Label>
                 <Select value={editedRecipe.materialItemId} onValueChange={v => setEditedRecipe({...editedRecipe, materialItemId: v})}>
                    <SelectTrigger><SelectValue placeholder="選擇材料"/></SelectTrigger>
                    <SelectContent>{specialItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent>
                </Select>
            </div>
        </div>
        <div className="flex justify-center items-center"><ArrowRight className="h-6 w-6"/></div>
        <div className="space-y-2">
             <Label>目標裝備 (僅顯示未上架的裝備)</Label>
             <Select value={editedRecipe.resultItemId} onValueChange={v => setEditedRecipe({...editedRecipe, resultItemId: v})}>
                <SelectTrigger><SelectValue placeholder="選擇目標裝備"/></SelectTrigger>
                <SelectContent>{targettableItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent>
            </Select>
        </div>
        <div className="flex items-center space-x-2 pt-4">
            <Checkbox 
                id="recipe-published" 
                checked={editedRecipe.isPublished} 
                onCheckedChange={checked => setEditedRecipe({...editedRecipe, isPublished: !!checked})}
            />
            <Label htmlFor="recipe-published">在合成參考表中顯示此配方</Label>
        </div>
      </CardContent>
      <CardFooter className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>取消</Button>
        <Button onClick={handleSave} disabled={isSaving}>{isSaving ? "儲存中..." : "儲存"}</Button>
      </CardFooter>
    </Card>
  );
}


export default function CraftingManagement({ items, craftRecipes, onRefresh, isLoading }: { items: Item[], craftRecipes: CraftRecipe[], onRefresh: () => Promise<void>, isLoading: boolean }) {
  const { toast } = useToast();
  const [isSaving, setIsSaving] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<Partial<CraftRecipe> | null>(null);

  const itemsById = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  
  const handleSave = async (recipeData: Partial<CraftRecipe>) => {
    setIsSaving(true);
    try {
        const result = await updateCraftRecipe(recipeData as CraftRecipe);
        if (result.error) throw new Error(result.error);
        toast({ title: '成功', description: '合成配方已儲存。' });
        setEditingRecipe(null);
        await onRefresh();
    } catch (e: any) {
        toast({ variant: 'destructive', title: '儲存失敗', description: e.message });
    } finally {
        setIsSaving(false);
    }
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-4">
        <div>
          <h3 className="text-lg font-semibold">裝備合成管理</h3>
          <p className="text-muted-foreground mt-2">
            定義裝備合成配方。例如：某裝備 + 某物品 = 新裝備。
          </p>
        </div>
        <Button onClick={() => setEditingRecipe({ isPublished: true })} disabled={!!editingRecipe}>新增配方</Button>
      </div>

       {editingRecipe && (
        <RecipeEditor 
            recipe={editingRecipe}
            items={items}
            onSave={handleSave}
            onCancel={() => setEditingRecipe(null)}
            isSaving={isSaving}
        />
       )}
      
      <div className="border rounded-md mt-4">
        <Table>
            <TableHeader>
                <TableRow>
                    <TableHead>產物</TableHead>
                    <TableHead>合成公式</TableHead>
                    <TableHead>狀態</TableHead>
                    <TableHead>操作</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
                {isLoading ? (
                  Array.from({ length: 2 }).map((_, i) => <TableRow key={i}><TableCell colSpan={4}><Skeleton className="h-8 w-full"/></TableCell></TableRow>)
                ) : craftRecipes.length === 0 ? (
                  <TableRow><TableCell colSpan={4} className="h-24 text-center">尚未建立任何配方</TableCell></TableRow>
                ) : (
                  craftRecipes.map(recipe => (
                    <TableRow key={recipe.id}>
                        <TableCell className="font-medium">{itemsById.get(recipe.resultItemId)?.name || 'N/A'}</TableCell>
                        <TableCell>
                            <div className="flex items-center gap-2">
                                <span>{itemsById.get(recipe.baseItemId)?.name || '?'}</span>
                                <Plus className="h-4 w-4"/>
                                <span>{itemsById.get(recipe.materialItemId)?.name || '?'}</span>
                            </div>
                        </TableCell>
                        <TableCell>
                           <span className={recipe.isPublished ? 'text-green-500' : 'text-red-500'}>
                                {recipe.isPublished ? '已發布' : '未發布'}
                            </span>
                        </TableCell>
                         <TableCell className="space-x-2">
                            <Button variant="ghost" size="icon" onClick={() => setEditingRecipe(recipe)}><Edit className="h-4 w-4"/></Button>
                            <Dialog>
                                <DialogTrigger asChild>
                                    <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4"/></Button>
                                </DialogTrigger>
                                <DialogContent>
                                    <DialogHeader>
                                        <DialogTitle>確認刪除</DialogTitle>
                                        <DialogDescription>您確定要刪除此合成配方嗎？</DialogDescription>
                                    </DialogHeader>
                                    <DialogFooter>
                                        <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
                                        <Button variant="destructive" onClick={() => handleSave({...recipe, _delete: true})}>刪除</Button>
                                    </DialogFooter>
                                </DialogContent>
                            </Dialog>
                        </TableCell>
                    </TableRow>
                  ))
                )}
            </TableBody>
        </Table>
      </div>
    </div>
  )
}
