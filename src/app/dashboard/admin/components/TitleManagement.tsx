
'use client';

import { useState } from 'react';
import { useToast } from '@/hooks/use-toast';
import { updateTitle } from '@/app/actions/update-title';
import type { Title, Item, StatKey, Skill } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Card, CardHeader, CardTitle, CardContent, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Edit, Trash2 } from 'lucide-react';
import { Switch } from '@/components/ui/switch';

const statKeyOptions: { label: string; value: StatKey }[] = [
    { label: '累計繳交任務數', value: 'task_submitted_count' },
    { label: '現有榮譽點數', value: 'honor_points' },
    { label: '生涯累積貨幣', value: 'currency_accumulated' },
    { label: '共鬥參與次數', value: 'combat_participation_count' },
    { label: '共鬥總攻擊次數', value: 'combat_action_count' },
    { label: '共鬥累積總傷害', value: 'combat_total_damage' },
    { label: '裸裝累積總傷害', value: 'combat_naked_damage' },
    { label: '共鬥倒下次數', value: 'combat_death_count' },
    { label: '完成主線任務數', value: 'task_type_main_count' },
    { label: '完成支線任務數', value: 'task_type_side_count' },
    { label: '完成特殊任務數', value: 'task_type_special_count' },
    { label: '完成一般任務數', value: 'task_type_general_count' },
    { label: "使用特定道具次數", value: 'item_usage_count' },
    { label: "特定道具造成0傷害次數", value: 'item_zero_damage_count' },
    { label: "使用特定技能次數", value: 'skill_usage_count' },
    { label: "擁有特殊道具數量", value: 'owned_special_item_count' },
];

function formatUnlockCondition(title: Title, items: Item[], skills: Skill[]): string {
    if (title.isManual) {
      return '手動發放';
    }

    const condition = title.unlockCondition;
    if (!condition || !condition.enabled) {
      return '未啟用';
    }

    const { statKey, threshold, itemId, skillId } = condition;
    const statOption = statKeyOptions.find((o) => o.value === statKey);
    
    let baseText = statOption ? `${statOption.label} >= ${threshold}` : `${statKey} >= ${threshold}`;

    if (itemId && (statKey === 'item_usage_count' || statKey === 'item_zero_damage_count')) {
        const itemName = items.find(i => i.id === itemId)?.name || itemId;
        baseText = `${statKey === 'item_usage_count' ? '使用' : '造成0傷'}「${itemName}」 >= ${threshold} 次`;
    } else if (skillId && statKey === 'skill_usage_count') {
        const skillName = skills.find(s => s.id === skillId)?.name || skillId;
        baseText = `使用「${skillName}」 >= ${threshold} 次`;
    }

    return baseText;
}


function TitleEditor({ title, items, skills, onSave, onCancel, isSaving }: { title: Partial<Title>, items: Item[], skills: Skill[], onSave: (data: Partial<Title>) => void, onCancel: () => void, isSaving: boolean }) {
    const { toast } = useToast();
    const [editedTitle, setEditedTitle] = useState<Partial<Title>>(title);
    const STAT_KEYS_REQUIRING_ITEM: StatKey[] = ['item_usage_count', 'item_zero_damage_count'];

    const handleSave = () => {
        if (!editedTitle.id || !editedTitle.name) {
            toast({ variant: 'destructive', title: '錯誤', description: 'ID 和名稱為必填項。' });
            return;
        }
        onSave(editedTitle);
    };
    
    const showItemSelector = STAT_KEYS_REQUIRING_ITEM.includes(editedTitle.unlockCondition?.statKey || '');
    const showSkillSelector = editedTitle.unlockCondition?.statKey === 'skill_usage_count';

    return (
        <Card className="mt-4 bg-muted/30">
            <CardHeader><CardTitle>{title.id ? '編輯稱號' : '新增稱號'}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                        <Label>ID (英文，不可重複)</Label>
                        <Input value={editedTitle.id || ''} onChange={e => setEditedTitle({ ...editedTitle, id: e.target.value })} disabled={!!title.id} />
                    </div>
                    <div className="space-y-2">
                        <Label>名稱</Label>
                        <Input value={editedTitle.name || ''} onChange={e => setEditedTitle({ ...editedTitle, name: e.target.value })} />
                    </div>
                    <div className="md:col-span-2 space-y-2">
                        <Label>描述</Label>
                        <Input value={editedTitle.description || ''} onChange={e => setEditedTitle({ ...editedTitle, description: e.target.value })} />
                    </div>
                </div>
                <div className="flex items-center space-x-2">
                    <Checkbox id="title-hidden" checked={editedTitle.isHidden} onCheckedChange={checked => setEditedTitle({ ...editedTitle, isHidden: !!checked })} />
                    <Label htmlFor="title-hidden">達成前隱藏此稱號</Label>
                </div>
                <div className="space-y-3">
                    <Label>發放方式</Label>
                    <RadioGroup 
                        value={editedTitle.isManual ? 'manual' : 'auto'} 
                        onValueChange={v => setEditedTitle({ ...editedTitle, isManual: v === 'manual', unlockCondition: v === 'manual' ? undefined : { enabled: true, statKey: 'honor_points', threshold: 0 }})}
                    >
                        <div className="flex items-center space-x-2"><RadioGroupItem value="manual" id="manual" /><Label htmlFor="manual">手動發放</Label></div>
                        <div className="flex items-center space-x-2"><RadioGroupItem value="auto" id="auto" /><Label htmlFor="auto">自動發放 (達成條件)</Label></div>
                    </RadioGroup>
                </div>
                 {!editedTitle.isManual && (
                    <div className="p-4 border rounded-md bg-background/50 space-y-4">
                        <div className="flex items-center justify-between">
                            <Label className="text-base font-semibold">自動解鎖條件</Label>
                             <div className="flex items-center gap-2">
                                <Label htmlFor="unlock-enabled" className="text-sm">{editedTitle.unlockCondition?.enabled ? '已啟用' : '未啟用'}</Label>
                                <Switch
                                    id="unlock-enabled"
                                    checked={editedTitle.unlockCondition?.enabled ?? false}
                                    onCheckedChange={checked =>
                                        setEditedTitle(prev => ({
                                            ...prev,
                                            unlockCondition: {
                                                ...(prev.unlockCondition!),
                                                enabled: checked,
                                            },
                                        }))
                                    }
                                />
                            </div>
                        </div>
                        <div className={cn("space-y-4", !(editedTitle.unlockCondition?.enabled) && "opacity-50 pointer-events-none")}>
                            <div className="space-y-2">
                                <Label>條件類型</Label>
                                <Select
                                    value={editedTitle.unlockCondition?.statKey}
                                    onValueChange={(value: StatKey) =>
                                        setEditedTitle(prev => ({
                                            ...prev,
                                            unlockCondition: {
                                                ...(prev.unlockCondition!),
                                                statKey: value,
                                            },
                                        }))
                                    }
                                >
                                    <SelectTrigger>
                                        <SelectValue placeholder="選擇一個統計條件" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {statKeyOptions.map(option => (
                                            <SelectItem key={option.value} value={option.value}>
                                                {option.label}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            
                            {showItemSelector && (
                                <div className="space-y-2">
                                    <Label>指定道具 (Target Item)</Label>
                                    <Select
                                        value={editedTitle.unlockCondition?.itemId}
                                        onValueChange={(value) =>
                                            setEditedTitle(prev => ({
                                                ...prev,
                                                unlockCondition: {
                                                    ...(prev.unlockCondition!),
                                                    itemId: value,
                                                },
                                            }))
                                        }
                                    >
                                        <SelectTrigger>
                                            <SelectValue placeholder="請選擇道具..." />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {items.map(item => (
                                                <SelectItem key={item.id} value={item.id}>
                                                    {item.name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}

                            {showSkillSelector && (
                                <div className="space-y-2">
                                    <Label>指定技能 (Target Skill)</Label>
                                    <Select
                                        value={editedTitle.unlockCondition?.skillId}
                                        onValueChange={(value) =>
                                            setEditedTitle(prev => ({
                                                ...prev,
                                                unlockCondition: {
                                                    ...(prev.unlockCondition!),
                                                    skillId: value,
                                                },
                                            }))
                                        }
                                    >
                                        <SelectTrigger>
                                            <SelectValue placeholder="請選擇技能..." />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {skills.map(skill => (
                                                <SelectItem key={skill.id} value={skill.id}>
                                                    {skill.name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}

                            <div className="space-y-2">
                                <Label>達成門檻 (次數/點數)</Label>
                                <Input
                                    type="number"
                                    value={editedTitle.unlockCondition?.threshold || 0}
                                    onChange={e =>
                                        setEditedTitle(prev => ({
                                            ...prev,
                                            unlockCondition: {
                                                ...(prev.unlockCondition!),
                                                threshold: parseInt(e.target.value) || 0,
                                            },
                                        }))
                                    }
                                />
                            </div>
                        </div>
                    </div>
                )}
            </CardContent>
            <CardFooter className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onCancel}>取消</Button>
                <Button onClick={handleSave} disabled={isSaving}>{isSaving ? "儲存中..." : "儲存"}</Button>
            </CardFooter>
        </Card>
    );
}

export default function TitleManagement({
  titles,
  items,
  skills,
  onTitleUpdated,
  isLoading,
}: {
  titles: Title[];
  items: Item[];
  skills: Skill[];
  onTitleUpdated: () => void;
  isLoading: boolean;
}) {
    const { toast } = useToast();
    const [isSaving, setIsSaving] = useState(false);
    const [editingTitle, setEditingTitle] = useState<Partial<Title> | null>(null);

    const handleSave = async (titleData: Partial<Title> & { _delete?: boolean }) => {
        setIsSaving(true);
        try {
            const result = await updateTitle(titleData);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '稱號已儲存。' });
            setEditingTitle(null);
            onTitleUpdated();
        } catch (e: any) {
            toast({ variant: 'destructive', title: '儲存失败', description: e.message });
        } finally {
            setIsSaving(false);
        }
    };


    return (
        <div>
            <div className="flex justify-between items-center mb-4">
                <div>
                    <h3 className="text-lg font-semibold">稱號管理</h3>
                    <p className="text-muted-foreground mt-1 text-sm">新增和管理一般及隱藏稱號的達成條件。</p>
                </div>
                <Button onClick={() => setEditingTitle({ isHidden: false, isManual: true })} disabled={!!editingTitle}>新增稱號</Button>
            </div>

            {editingTitle && (
                <TitleEditor
                    title={editingTitle}
                    items={items}
                    skills={skills}
                    onSave={handleSave}
                    onCancel={() => setEditingTitle(null)}
                    isSaving={isSaving}
                />
            )}

             <div className="border rounded-md mt-4">
                <Table>
                    <TableHeader><TableRow><TableHead>名稱</TableHead><TableHead>描述</TableHead><TableHead>達成條件</TableHead><TableHead>狀態</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                    <TableBody>
                        {isLoading ? (
                            <TableRow><TableCell colSpan={5}><Skeleton className="h-8 w-full"/></TableCell></TableRow>
                        ) : titles.length > 0 ? (
                            titles.map(title => (
                                <TableRow key={title.id}>
                                    <TableCell>{title.name}</TableCell>
                                    <TableCell className="text-xs text-muted-foreground max-w-xs truncate">{title.description}</TableCell>
                                    <TableCell className="text-xs">{formatUnlockCondition(title, items, skills)}</TableCell>
                                    <TableCell>{title.isHidden ? '隱藏' : '公開'}</TableCell>
                                    <TableCell>
                                        <Button variant="ghost" size="icon" onClick={() => setEditingTitle(title)}><Edit className="h-4 w-4"/></Button>
                                        <AlertDialog>
                                            <AlertDialogTrigger asChild><Button variant="ghost" size="icon" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4"/></Button></AlertDialogTrigger>
                                            <AlertDialogContent>
                                                <AlertDialogHeader><AlertDialogTitle>確認刪除</AlertDialogTitle><AlertDialogDescription>您確定要刪除稱號「{title.name}」嗎？</AlertDialogDescription></AlertDialogHeader>
                                                <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={() => handleSave({...title, _delete: true})}>刪除</AlertDialogAction></AlertDialogFooter>
                                            </AlertDialogContent>
                                        </AlertDialog>
                                    </TableCell>
                                </TableRow>
                            ))
                        ) : (
                            <TableRow><TableCell colSpan={5} className="h-24 text-center">尚未建立任何稱號</TableCell></TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}
