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
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { getAdminStaticData } from '@/app/actions/get-admin-data-paginated';
import { FACTIONS, RACES } from '@/lib/game-data';
import { RefreshCw, Hammer, PackagePlus, Wrench, History, Award, KeyRound, BarChart, Archive, RotateCcw, Bell, ShieldCheck, Swords, Sparkles, Trophy, Loader2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import type { User, TaskType, Item, CraftRecipe, Skill, SkillEffect, SkillEffectType, Title, CombatEncounter, CombatLog, EndOfBattleRewards, AdminNotification, StatKey } from '@/lib/types';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Terminal } from 'lucide-react';
import { updateSkill } from '@/app/actions/update-skill';
import { updateTitle } from '@/app/actions/update-title';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Badge } from '@/components/ui/badge';
import { distributeRewards, FilterCriteria } from '@/app/actions/distribute-rewards';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDoc, useFirestore, useMemoFirebase, useCollection, useUser } from '@/firebase';
import { doc, collection, query, orderBy, limit, writeBatch, Timestamp } from 'firebase/firestore';
import { createBattle, startBattle, endBattle, addMonstersToBattle } from '@/app/actions/create-battle';
import { getBattleLogs } from '@/app/actions/get-battle-logs';
import { awardBattleDamageRewards } from '@/app/actions/award-battle-damage-rewards';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { archiveAndProcessBattleLogs } from '@/app/actions/archive-battle-logs';
import { getCombatEncountersPaginated } from '@/app/actions/get-admin-data-paginated';
import AdminNotifications from './components/AdminNotifications';
import AccountApproval from './components/AccountApproval';
import TaskManagement from './components/TaskManagement';
import StoreManagement from './components/StoreManagement';
import CraftingManagement from './components/CraftingManagement';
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
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { useStorage } from '@/firebase';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Edit, Plus, X } from 'lucide-react';


const statKeyOptions: { label: string; value: StatKey }[] = [
    { label: '累計繳交任務數', value: 'task_submitted_count' },
    { label: '現有榮譽點數', value: 'honor_points' },
    { label: '生涯累積貨幣', value: 'currency_accumulated' },
    { label: '共鬥參與次數', value: 'combat_participation_count' },
    { label: '共鬥總攻擊次數', value: 'combat_action_count' },
    { label: '共鬥累積總傷害', value: 'combat_total_damage' },
    { label: '共鬥倒下次數', value: 'combat_death_count' },
    { label: '完成主線任務數', value: 'task_type_main_count' },
    { label: '完成支線任務數', value: 'task_type_side_count' },
];

const skillEffectTypes: { value: SkillEffectType; label: string; requiresItem: boolean }[] = [
    { value: 'hp_recovery', label: '恢復HP', requiresItem: false },
    { value: 'direct_damage', label: '造成直接傷害', requiresItem: false },
    { value: 'atk_buff', label: '增加攻擊倍率(%)', requiresItem: false },
    { value: 'def_buff', label: '增加防禦倍率(%)', requiresItem: false },
    { value: 'hp_cost', label: '扣除HP', requiresItem: false },
    { value: 'probabilistic_damage', label: '機率傷害', requiresItem: false },
];

function formatSkillEffects(effects: SkillEffect[]): string {
    if (!effects || effects.length === 0) return '無';
    return effects.map(e => {
        const typeLabel = skillEffectTypes.find(t => t.value === e.effectType)?.label || e.effectType;
        if (e.effectType === 'probabilistic_damage') {
            return `${e.probability}%機率造成 ${e.value} 傷害`;
        }
        return `${typeLabel}: ${e.value}`;
    }).join(', ');
}


function SkillEditor({
    skill,
    onSave,
    onCancel,
    isSaving,
    owner,
}: {
    skill: Partial<Skill>;
    onSave: (skill: Partial<Skill>) => void;
    onCancel: () => void;
    isSaving: boolean;
    owner: { factionId: string; raceId: string };
}) {
    const { toast } = useToast();
    const [editedSkill, setEditedSkill] = useState<Partial<Skill>>({
        ...skill,
        factionId: owner.factionId,
        raceId: owner.raceId,
        effects: skill.effects || [],
    });

    const handleEffectChange = (index: number, field: keyof SkillEffect, value: any) => {
        const newEffects = [...(editedSkill.effects || [])];
        const effect = { ...newEffects[index] };
        
        (effect as any)[field] = value;

        // Reset irrelevant fields when effectType changes
        if (field === 'effectType') {
            if (value !== 'probabilistic_damage') {
                delete effect.probability;
            }
            if (value !== 'atk_buff' && value !== 'def_buff') {
                delete effect.duration;
            }
            if (value === 'probabilistic_damage' && !effect.probability) {
                effect.probability = 100;
            }
        }

        newEffects[index] = effect;
        setEditedSkill({ ...editedSkill, effects: newEffects });
    };

    const addEffect = () => {
        const newEffect: SkillEffect = { effectType: 'hp_recovery', value: '0' };
        setEditedSkill({ ...editedSkill, effects: [...(editedSkill.effects || []), newEffect] });
    };

    const removeEffect = (index: number) => {
        setEditedSkill({ ...editedSkill, effects: editedSkill.effects?.filter((_, i) => i !== index) });
    };
    
    const handleSave = () => {
        if (!editedSkill.id || !editedSkill.name) {
            toast({ variant: 'destructive', title: '錯誤', description: '技能 ID 和名稱為必填項目。'});
            return;
        }
        onSave(editedSkill);
    };

    return (
        <Card className="mt-4 bg-muted/30">
            <CardHeader>
                <CardTitle>{skill.id ? '編輯技能' : '新增技能'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                        <Label>ID (英文，不可重複)</Label>
                        <Input value={editedSkill.id || ''} onChange={e => setEditedSkill({ ...editedSkill, id: e.target.value })} disabled={!!skill.id} placeholder="skill-001" />
                    </div>
                    <div className="space-y-2">
                        <Label>名稱</Label>
                        <Input value={editedSkill.name || ''} onChange={e => setEditedSkill({ ...editedSkill, name: e.target.value })} placeholder="技能名稱" />
                    </div>
                    <div className="md:col-span-2 space-y-2">
                        <Label>描述</Label>
                        <Input value={editedSkill.description || ''} onChange={e => setEditedSkill({ ...editedSkill, description: e.target.value })} placeholder="技能效果說明" />
                    </div>
                    <div className="space-y-2">
                        <Label>冷卻回合</Label>
                        <Input type="number" value={editedSkill.cooldown || 0} onChange={e => setEditedSkill({ ...editedSkill, cooldown: parseInt(e.target.value) || 0 })} />
                    </div>
                </div>

                <div className="space-y-4">
                    <div className="flex justify-between items-center">
                        <Label>效果</Label>
                        <Button size="sm" variant="outline" onClick={addEffect}><Plus className="mr-2 h-4 w-4" />新增效果</Button>
                    </div>
                    {(editedSkill.effects || []).map((effect, index) => (
                        <div key={index} className="p-3 border rounded-md bg-background/50 space-y-3 relative">
                            <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-6 w-6" onClick={() => removeEffect(index)}><X className="h-4 w-4" /></Button>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <Select value={effect.effectType} onValueChange={(v) => handleEffectChange(index, 'effectType', v)}>
                                    <SelectTrigger><SelectValue placeholder="效果類型" /></SelectTrigger>
                                    <SelectContent>
                                        {skillEffectTypes.map(type => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                                {effect.effectType === 'probabilistic_damage' && (
                                    <Input type="number" placeholder="機率 (0-100)%" value={effect.probability || ''} onChange={e => handleEffectChange(index, 'probability', parseInt(e.target.value))} />
                                )}
                            </div>
                            <Input placeholder="數值 (e.g. 1.5, -10, 2d6)" value={effect.value || ''} onChange={e => handleEffectChange(index, 'value', e.target.value)} />
                            {(effect.effectType === 'atk_buff' || effect.effectType === 'def_buff') && (
                                <Input type="number" placeholder="持續回合數 (選填)" value={effect.duration || ''} onChange={e => handleEffectChange(index, 'duration', parseInt(e.target.value))} />
                            )}
                        </div>
                    ))}
                </div>
            </CardContent>
            <CardFooter className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onCancel}>取消</Button>
                <Button onClick={handleSave} disabled={isSaving}>{isSaving ? "儲存中..." : "儲存"}</Button>
            </CardFooter>
        </Card>
    );
}


function SkillManagement({
  skills,
  onSkillUpdated,
  isLoading,
}: {
  skills: Skill[];
  onSkillUpdated: (skill: Partial<Skill> & { _delete?: boolean }) => void;
  isLoading: boolean;
}) {
    const { toast } = useToast();
    const [isSaving, setIsSaving] = useState(false);
    const [editingSkill, setEditingSkill] = useState<Partial<Skill> | null>(null);
    const [activeFactionTab, setActiveFactionTab] = useState<string>('yelu');
    const [activeRaceTab, setActiveRaceTab] = useState<string>('corruptor');

    const handleFactionTabChange = (value: string) => {
        setActiveFactionTab(value);
        setEditingSkill(null);
        setActiveRaceTab(Object.keys(RACES)[0]); 
    };
    
    const handleRaceTabChange = (value: string) => {
        setActiveRaceTab(value);
        setEditingSkill(null);
    };

    const handleSave = async (skillData: Partial<Skill> & { _delete?: boolean }) => {
        setIsSaving(true);
        try {
            const result = await updateSkill(skillData);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '技能已儲存。' });
            setEditingSkill(null);
            onSkillUpdated(skillData);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '儲存失败', description: e.message });
        } finally {
            setIsSaving(false);
        }
    };

    const currentSkills = useMemo(() => {
        return skills.filter(skill => skill.factionId === activeFactionTab && skill.raceId === activeRaceTab);
    }, [skills, activeFactionTab, activeRaceTab]);
    

    return (
        <div>
            <div className="flex justify-between items-center mb-4">
                <div>
                    <h3 className="text-lg font-semibold">技能管理</h3>
                    <p className="text-muted-foreground mt-1 text-sm">管理不同陣營和種族的可用技能。</p>
                </div>
                 <Button onClick={() => setEditingSkill({ cooldown: 0, effects: [] })} disabled={!!editingSkill}>新增技能</Button>
            </div>
            
            <Tabs value={activeFactionTab} onValueChange={handleFactionTabChange}>
                <TabsList className="grid w-full grid-cols-3">
                     {Object.values(FACTIONS).map(tab => (
                        <TabsTrigger key={tab.id} value={tab.id}>{tab.name}</TabsTrigger>
                    ))}
                </TabsList>
            </Tabs>

            <Tabs value={activeRaceTab} onValueChange={handleRaceTabChange} className="mt-4">
                <TabsList className="grid w-full grid-cols-3">
                    {Object.values(RACES).map(tab => (
                        <TabsTrigger key={tab.id} value={tab.id}>{tab.name}</TabsTrigger>
                    ))}
                </TabsList>
            </Tabs>
            
            {editingSkill && (
                <SkillEditor
                    skill={editingSkill}
                    onSave={handleSave}
                    onCancel={() => setEditingSkill(null)}
                    isSaving={isSaving}
                    owner={{factionId: activeFactionTab, raceId: activeRaceTab}}
                />
            )}

            <div className="border rounded-md mt-4">
                <Table>
                    <TableHeader><TableRow><TableHead>名稱</TableHead><TableHead>效果</TableHead><TableHead>冷卻</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                    <TableBody>
                        {isLoading ? (
                            <TableRow><TableCell colSpan={4}><Skeleton className="h-8 w-full"/></TableCell></TableRow>
                        ) : currentSkills.length > 0 ? (
                            currentSkills.map(skill => (
                                <TableRow key={skill.id}>
                                    <TableCell>{skill.name}</TableCell>
                                    <TableCell className="text-xs truncate max-w-xs">{formatSkillEffects(skill.effects)}</TableCell>
                                    <TableCell>{skill.cooldown}</TableCell>
                                    <TableCell>
                                        <Button variant="ghost" size="icon" onClick={() => setEditingSkill(skill)}><Edit className="h-4 w-4"/></Button>
                                        <AlertDialog>
                                            <AlertDialogTrigger asChild><Button variant="ghost" size="icon" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4"/></Button></AlertDialogTrigger>
                                            <AlertDialogContent>
                                                <AlertDialogHeader><AlertDialogTitle>確認刪除</AlertDialogTitle><AlertDialogDescription>您確定要刪除「{skill.name}」嗎？</AlertDialogDescription></AlertDialogHeader>
                                                <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={() => handleSave({...skill, _delete: true})}>刪除</AlertDialogAction></AlertDialogFooter>
                                            </AlertDialogContent>
                                        </AlertDialog>
                                    </TableCell>
                                </TableRow>
                            ))
                        ) : (
                            <TableRow><TableCell colSpan={4} className="h-24 text-center">此分類尚無技能</TableCell></TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}

function TitleEditor({ title, items, onSave, onCancel, isSaving }: { title: Partial<Title>, items: Item[], onSave: (data: Partial<Title>) => void, onCancel: () => void, isSaving: boolean }) {
    const { toast } = useToast();
    const [editedTitle, setEditedTitle] = useState<Partial<Title>>(title);

    const handleSave = () => {
        if (!editedTitle.id || !editedTitle.name) {
            toast({ variant: 'destructive', title: '錯誤', description: 'ID 和名稱為必填項。' });
            return;
        }
        onSave(editedTitle);
    };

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


function TitleManagement({
  titles,
  items,
  onTitleUpdated,
  isLoading,
}: {
  titles: Title[];
  items: Item[];
  onTitleUpdated: (title: Partial<Title> & { _delete?: boolean }) => void;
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
            onTitleUpdated(titleData);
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
                                    <TableCell className="text-xs">TODO</TableCell>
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

function RewardDistribution({ users, items, titles, isLoading, onRefreshUsers }: { users: User[], items: Item[], titles: Title[], isLoading: boolean, onRefreshUsers: () => void }) {
    const { toast } = useToast();
    const [mode, setMode] = useState<'filter' | 'single'>('filter');
    const [filters, setFilters] = useState<FilterCriteria>({});
    const [rewards, setRewards] = useState({ honorPoints: 0, currency: 0, itemId: '', titleId: '', logMessage: '' });
    const [selectedUser, setSelectedUser] = useState<string>('');
    const [preview, setPreview] = useState<{ count: number; users: { id: string; roleName: string }[] } | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);

    const handleReset = () => {
        setFilters({});
        setRewards({ honorPoints: 0, currency: 0, itemId: '', titleId: '', logMessage: '' });
        setSelectedUser('');
        setPreview(null);
        toast({ title: '已重設', description: '所有篩選和獎勵條件都已清空。' });
    };

    const handlePreview = async () => {
        setIsProcessing(true);
        setPreview(null);
        try {
            const payload = {
                targetUserIds: mode === 'single' ? (selectedUser ? [selectedUser] : []) : undefined,
                filters: mode === 'filter' ? filters : undefined,
                rewards: { logMessage: "Preview" },
            };
            
            if (mode === 'single' && !selectedUser) {
                toast({ variant: 'destructive', title: '錯誤', description: '請選擇一位玩家。'});
                setIsProcessing(false);
                return;
            }
            
            const result = await distributeRewards(payload);
            if (result.error) throw new Error(result.error);
            
            if (!result.processedUsers || result.processedUsers.length === 0) {
                 toast({ variant: 'default', title: '預覽結果', description: '沒有任何玩家符合條件。'});
                 setPreview({ count: 0, users: [] });
            } else {
                setPreview({
                    count: result.processedCount || 0,
                    users: result.processedUsers || [],
                });
            }
        } catch (e: any) {
            toast({ variant: 'destructive', title: '預覽失敗', description: e.message });
        } finally {
            setIsProcessing(false);
        }
    };

    const handleDistribute = async () => {
        if (!rewards.logMessage) {
            toast({ variant: 'destructive', title: '錯誤', description: '請輸入獎勵發放的日誌訊息。' });
            return;
        }

        const userIdsToDistribute = mode === 'single' 
            ? (selectedUser ? [selectedUser] : []) 
            : (preview?.users.map(u => u.id) || []);

        if (userIdsToDistribute.length === 0) {
            toast({ variant: 'destructive', title: '錯誤', description: '沒有指定任何發放對象。' });
            return;
        }

        setIsProcessing(true);
        try {
            const result = await distributeRewards({
                targetUserIds: userIdsToDistribute,
                rewards: {
                    honorPoints: rewards.honorPoints || undefined,
                    currency: rewards.currency || undefined,
                    itemId: rewards.itemId || undefined,
                    titleId: rewards.titleId || undefined,
                    logMessage: rewards.logMessage,
                },
            });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `已向 ${result.processedCount} 位玩家發放獎勵。` });
            handleReset();
            onRefreshUsers();
        } catch (e: any) {
            toast({ variant: 'destructive', title: '發放失敗', description: e.message });
        } finally {
            setIsProcessing(false);
        }
    };
    
    if (isLoading) return <Skeleton className="w-full h-64" />;

    return (
        <div>
            <h3 className="text-lg font-semibold">特殊獎勵發放</h3>
            <p className="text-muted-foreground mt-1 text-sm">
                使用複合篩選條件或指定單一玩家來發放獎勵。
            </p>
            
            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>1. 選擇目標</CardTitle>
                </CardHeader>
                <CardContent>
                    <RadioGroup value={mode} onValueChange={(v) => { setMode(v as any); setFilters({}); setPreview(null); setSelectedUser('') }} className="mb-4">
                        <div className="flex items-center space-x-2"><RadioGroupItem value="filter" id="filter" /><Label htmlFor="filter">複合篩選</Label></div>
                        <div className="flex items-center space-x-2"><RadioGroupItem value="single" id="single" /><Label htmlFor="single">指定單一玩家</Label></div>
                    </RadioGroup>
                    
                    {mode === 'filter' && (
                        <div className="p-4 border rounded-md bg-muted/30 grid grid-cols-1 md:grid-cols-2 gap-4">
                           {/* Filters */}
                            <Select onValueChange={v => setFilters(f => ({ ...f, factionId: v === 'all' ? undefined : v }))} value={filters.factionId || 'all'}>
                                <SelectTrigger><SelectValue placeholder="所有陣營" /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">所有陣營</SelectItem>
                                    {Object.values(FACTIONS).map(f => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                             <Select onValueChange={v => setFilters(f => ({ ...f, raceId: v === 'all' ? undefined : v }))} value={filters.raceId || 'all'}>
                                <SelectTrigger><SelectValue placeholder="所有種族" /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">所有種族</SelectItem>
                                    {Object.values(RACES).map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">榮譽點 &gt;=</Label>
                                <Input type="number" placeholder="數量" value={filters.honorPoints_val ?? ''} onChange={e => setFilters(f => ({...f, honorPoints_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                             <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">累計貨幣 &gt;=</Label>
                                <Input type="number" placeholder="數量" value={filters.currency_val ?? ''} onChange={e => setFilters(f => ({...f, currency_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                             <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">任務數 &gt;=</Label>
                                <Input type="number" placeholder="數量" value={filters.taskCount_val ?? ''} onChange={e => setFilters(f => ({...f, taskCount_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">共鬥次數 &gt;=</Label>
                                <Input type="number" placeholder="次數" value={filters.participatedBattleCount_val ?? ''} onChange={e => setFilters(f => ({...f, participatedBattleCount_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">倒下次數 &gt;=</Label>
                                <Input type="number" placeholder="次數" value={filters.hpZeroCount_val ?? ''} onChange={e => setFilters(f => ({...f, hpZeroCount_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                             <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">使用道具</Label>
                                <Select onValueChange={v => setFilters(f => ({ ...f, itemUse_id: v === 'none' ? undefined : v as any}))} value={filters.itemUse_id || 'none'}>
                                  <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">無</SelectItem>
                                    {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                                <Label className="shrink-0 whitespace-nowrap">&gt;=</Label>
                                <Input type="number" placeholder="次數" value={filters.itemUse_val ?? ''} onChange={e => setFilters(f => ({...f, itemUse_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">持有道具</Label>
                                <Select onValueChange={v => setFilters(f => ({ ...f, itemHold_id: v === 'none' ? undefined : v }))} value={filters.itemHold_id || 'none'}>
                                  <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">無</SelectItem>
                                    {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                            </div>
                             <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4 items-center p-2 border rounded-md">
                                <div className="md:col-span-2">
                                    <Label className="font-semibold">任務提交日期範圍</Label>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="start-date" className="text-xs">開始日期</Label>
                                    <Input
                                        id="start-date"
                                        type="date"
                                        value={filters.taskSubmissionDateRange?.start || ''}
                                        onChange={e => setFilters(f => ({ ...f, taskSubmissionDateRange: { start: e.target.value, end: f.taskSubmissionDateRange?.end || '' } }))}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="end-date" className="text-xs">結束日期</Label>
                                    <Input
                                        id="end-date"
                                        type="date"
                                        value={filters.taskSubmissionDateRange?.end || ''}
                                        onChange={e => setFilters(f => ({ ...f, taskSubmissionDateRange: { start: f.taskSubmissionDateRange?.start || '', end: e.target.value } }))}
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                    {mode === 'single' && (
                        <Select onValueChange={setSelectedUser} value={selectedUser}>
                            <SelectTrigger><SelectValue placeholder="選擇一個玩家..." /></SelectTrigger>
                            <SelectContent>
                                {users.map(u => <SelectItem key={u.id} value={u.id}>{u.roleName}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    )}
                </CardContent>
            </Card>

            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>2. 設定獎勵內容</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex gap-2 items-center">
                        <Label className="shrink-0">活動日誌訊息</Label>
                        <Input placeholder="例如：新年紅包" value={rewards.logMessage} onChange={e => setRewards(r => ({ ...r, logMessage: e.target.value }))} />
                    </div>
                     <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                             <Label>榮譽點</Label>
                             <Input type="number" value={rewards.honorPoints} onChange={e => setRewards(r => ({ ...r, honorPoints: parseInt(e.target.value) || 0}))} />
                        </div>
                        <div className="space-y-2">
                             <Label>貨幣</Label>
                             <Input type="number" value={rewards.currency} onChange={e => setRewards(r => ({ ...r, currency: parseInt(e.target.value) || 0}))} />
                        </div>
                         <div className="space-y-2">
                            <Label>道具</Label>
                            <Select onValueChange={v => setRewards(r => ({ ...r, itemId: v === 'none' ? '' : v}))} value={rewards.itemId || 'none'}>
                                <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="none">無</SelectItem>
                                    {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                         </div>
                         <div className="space-y-2">
                            <Label>稱號</Label>
                            <Select onValueChange={v => setRewards(r => ({ ...r, titleId: v === 'none' ? '' : v}))} value={rewards.titleId || 'none'}>
                                <SelectTrigger><SelectValue placeholder="選擇稱號"/></SelectTrigger>
                                <SelectContent>
                                     <SelectItem value="none">無</SelectItem>
                                     {titles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                         </div>
                     </div>
                </CardContent>
            </Card>

             <Card className="mt-4">
                <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>3. 預覽與發放</CardTitle>
                    <Button variant="ghost" size="icon" onClick={handleReset}><RotateCcw className="h-4 w-4" /></Button>
                </CardHeader>
                <CardContent>
                    <Button onClick={handlePreview} disabled={isProcessing} className="w-full">
                        {isProcessing && !preview ? '預覽中...' : '預覽發放對象'}
                    </Button>
                    {preview && (
                        <div className="mt-4 p-4 border rounded-md">
                            <h4 className="font-semibold">預覽結果：共 {preview.count} 位玩家</h4>
                            {preview.count > 0 ? (
                                <>
                                <ScrollArea className="h-40 mt-2">
                                    <ul className="text-sm text-muted-foreground list-disc pl-5">
                                        {preview.users.map(u => <li key={u.id}>{u.roleName}</li>)}
                                    </ul>
                                </ScrollArea>
                                <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                        <Button variant="destructive" className="w-full mt-4" disabled={isProcessing}>確認發放</Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                        <AlertDialogHeader>
                                            <AlertDialogTitle>您確定要發放獎勵嗎？</AlertDialogTitle>
                                            <AlertDialogDescription>
                                                此操作將會對 {preview.count} 位玩家發放獎勵，此操作無法復原。
                                            </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                            <AlertDialogCancel>取消</AlertDialogCancel>
                                            <AlertDialogAction onClick={handleDistribute}>確定發放</AlertDialogAction>
                                        </AlertDialogFooter>
                                    </AlertDialogContent>
                                </AlertDialog>
                                </>
                            ) : <p className="text-muted-foreground text-center py-4">沒有符合條件的玩家。</p>}
                        </div>
                    )}
                </CardContent>
            </Card>

        </div>
    );
}

function BattleLogViewer({ battleId, battleName }: { battleId: string, battleName: string }) {
    const [logs, setLogs] = useState<CombatLog[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchLogs = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        const result = await getBattleLogs(battleId);
        if (result.error) {
            setError(result.error);
        } else {
            setLogs(result.logs || []);
        }
        setIsLoading(false);
    }, [battleId]);

    useEffect(() => {
        fetchLogs();
    }, [fetchLogs]);

    return (
        <DialogContent className="max-w-2xl">
            <DialogHeader>
                <DialogTitle>戰鬥紀錄: {battleName}</DialogTitle>
                <DialogDescription>此戰場的所有事件紀錄。</DialogDescription>
            </DialogHeader>
            <ScrollArea className="h-[60vh] mt-4 pr-4">
                {isLoading && <Skeleton className="h-full w-full" />}
                {error && <Alert variant="destructive"><AlertTitle>錯誤</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
                {!isLoading && !error && logs.length === 0 && <p className="text-muted-foreground text-center py-8">沒有紀錄</p>}
                <div className="space-y-2 font-mono text-sm">
                    {logs.map(log => (
                        <p key={log.id}><span className="text-muted-foreground mr-2">[{new Date(log.timestamp).toLocaleString()}]</span>{log.logData}</p>
                    ))}
                </div>
            </ScrollArea>
        </DialogContent>
    )
}

function DamageRewardDialog({ battleId, battleName, allItems, allTitles, onAwarded }: { battleId: string, battleName: string, allItems: Item[], allTitles: Title[], onAwarded: () => void}) {
    const { toast } = useToast();
    const [isOpen, setIsOpen] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [damageStats, setDamageStats] = useState<any[] | null>(null);
    const [mvps, setMvps] = useState<{ yelu?: any, association?: any, wanderer?: any } | null>(null);

    const [thresholdRewards, setThresholdRewards] = useState([
        { damageThreshold: 1000, titleId: '', itemId: '', honorPoints: 0, currency: 0 }
    ]);
    const [topYeluPlayerReward, setTopYeluPlayerReward] = useState({ enabled: false, titleId: '', itemId: '', honorPoints: 0, currency: 0 });
    const [topAssociationPlayerReward, setTopAssociationPlayerReward] = useState({ enabled: false, titleId: '', itemId: '', honorPoints: 0, currency: 0 });
    const [topWandererPlayerReward, setTopWandererPlayerReward] = useState({ enabled: false, titleId: '', itemId: '', honorPoints: 0, currency: 0 });

    const addThresholdTier = () => setThresholdRewards(prev => [...prev, { damageThreshold: 0, titleId: '', itemId: '', honorPoints: 0, currency: 0 }]);
    const removeThresholdTier = (index: number) => setThresholdRewards(prev => prev.filter((_, i) => i !== index));
    const handleThresholdChange = (index: number, field: string, value: any) => {
        setThresholdRewards(prev => prev.map((tier, i) => i === index ? { ...tier, [field]: value } : tier));
    };

    const handlePreviewDamage = async () => {
        setIsProcessing(true);
        setDamageStats(null);
        setMvps(null);
        try {
            const result = await awardBattleDamageRewards({ 
                battleId, 
                isPreview: true, 
                thresholdRewards: [], 
                topYeluPlayerReward: { enabled: false }, 
                topAssociationPlayerReward: { enabled: false },
                topWandererPlayerReward: { enabled: false },
            });
            if (result.error) throw new Error(result.error);
            
            const stats = result.damageStats || [];
            setDamageStats(stats);
            
            if (stats.length === 0) {
                 toast({ variant: 'default', title: '無傷害紀錄', description: '此戰場沒有玩家造成傷害的紀錄。' });
            } else {
                // Calculate MVPs
                const yeluPlayers = stats.filter(p => p.factionId === 'yelu');
                const associationPlayers = stats.filter(p => p.factionId === 'association');
                const wandererPlayers = stats.filter(p => p.factionId === 'wanderer');

                setMvps({
                    yelu: yeluPlayers.length > 0 ? yeluPlayers[0] : null,
                    association: associationPlayers.length > 0 ? associationPlayers[0] : null,
                    wanderer: wandererPlayers.length > 0 ? wandererPlayers[0] : null,
                });
            }
        } catch (error: any) {
            toast({ variant: 'destructive', title: '預覽失敗', description: error.message });
        } finally {
            setIsProcessing(false);
        }
    }

    const handleAward = async () => {
        setIsProcessing(true);
        try {
            const result = await awardBattleDamageRewards({
                battleId,
                thresholdRewards: thresholdRewards.filter(t => t.damageThreshold > 0),
                topYeluPlayerReward,
                topAssociationPlayerReward,
                topWandererPlayerReward
            });
            if (result.error) throw new Error(result.error);
            toast({ title: '操作成功', description: result.message, duration: 8000 });
            onAwarded();
            setIsOpen(false);
        } catch (error: any) {
            toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsProcessing(false);
        }
    };
    
    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm"><Award className="h-4 w-4 mr-2"/>結算傷害獎勵</Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl">
                <DialogHeader>
                    <DialogTitle>結算戰役傷害獎勵: {battleName}</DialogTitle>
                    <DialogDescription>為在此戰役中表現出色的玩家授予獎勵。</DialogDescription>
                </DialogHeader>
                <div className="space-y-6 py-4 max-h-[70vh] overflow-y-auto pr-4">
                    {/* Damage Stats Preview */}
                    <div className="space-y-2">
                        <Button variant="secondary" onClick={handlePreviewDamage} disabled={isProcessing} className="w-full">
                           <BarChart className="h-4 w-4 mr-2"/> {isProcessing && damageStats === null ? '讀取中...' : '預覽傷害統計'}
                        </Button>

                        {mvps && (
                            <div className="border rounded-lg p-4">
                                <h4 className="font-semibold mb-2 text-center">陣營 MVP 預覽</h4>
                                <div className="grid grid-cols-3 gap-2 text-center">
                                    {[
                                        { factionId: 'yelu', label: '夜鷺', mvp: mvps.yelu },
                                        { factionId: 'association', label: '協會', mvp: mvps.association },
                                        { factionId: 'wanderer', label: '流浪者', mvp: mvps.wanderer },
                                    ].map(({ factionId, label, mvp }) => {
                                        const factionInfo = FACTIONS[factionId as keyof typeof FACTIONS];
                                        return (
                                            <div key={factionId} className="flex flex-col items-center p-2 rounded-md border">
                                                <h5 className="font-semibold text-sm" style={{color: factionInfo?.color}}>{label} MVP</h5>
                                                {mvp ? (
                                                    <>
                                                        <p className="font-mono text-base truncate" title={mvp.roleName}>{mvp.roleName}</p>
                                                        <p className="text-xs text-muted-foreground">{mvp.totalDamage.toLocaleString()} 傷害</p>
                                                    </>
                                                ) : <p className="text-xs text-muted-foreground mt-2">無</p>}
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>
                        )}

                        {damageStats && damageStats.length > 0 && (
                            <div className="border rounded-md max-h-48 overflow-y-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>玩家</TableHead>
                                            <TableHead>陣營</TableHead>
                                            <TableHead className="text-right">總傷害</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {damageStats.map(stat => (
                                            <TableRow key={stat.userId}>
                                                <TableCell>{stat.roleName}</TableCell>
                                                <TableCell>
                                                    <Badge style={{ backgroundColor: FACTIONS[stat.factionId as keyof typeof FACTIONS]?.color, color: 'white' }}>
                                                        {FACTIONS[stat.factionId as keyof typeof FACTIONS]?.name || stat.factionId}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-right font-mono">{stat.totalDamage}</TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                    </div>
                    <Separator/>

                    {/* Threshold Reward */}
                    <div className="p-4 border rounded-lg space-y-4">
                         <div className="flex items-center justify-between">
                            <Label className="text-base font-semibold flex items-center gap-2">
                                <Trophy className="h-5 w-5"/> 傷害達標獎勵
                            </Label>
                            <Button size="sm" variant="outline" onClick={addThresholdTier}><Plus className="h-4 w-4 mr-2"/>新增一層</Button>
                        </div>
                        {thresholdRewards.map((tier, index) => (
                            <div key={index} className="p-3 border rounded-md bg-background/50 space-y-3 relative">
                                <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-7 w-7 text-muted-foreground" onClick={() => removeThresholdTier(index)}><X className="h-4 w-4"/></Button>
                                <div className="space-y-2">
                                    <Label>傷害閾值</Label>
                                    <Input type="number" value={tier.damageThreshold} onChange={e => handleThresholdChange(index, 'damageThreshold', parseInt(e.target.value) || 0)} />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <div className="space-y-2"><Label>榮譽點</Label><Input type="number" value={tier.honorPoints} onChange={e => handleThresholdChange(index, 'honorPoints', parseInt(e.target.value) || 0)} /></div>
                                    <div className="space-y-2"><Label>貨幣</Label><Input type="number" value={tier.currency} onChange={e => handleThresholdChange(index, 'currency', parseInt(e.target.value) || 0)} /></div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                     <div className="space-y-2"><Label>獎勵道具</Label><Select value={tier.itemId || 'none'} onValueChange={(v) => handleThresholdChange(index, 'itemId', v === 'none' ? '' : v)}><SelectTrigger><SelectValue placeholder="無"/></SelectTrigger><SelectContent><SelectItem value="none">無</SelectItem>{allItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent></Select></div>
                                     <div className="space-y-2"><Label>獎勵稱號</Label><Select value={tier.titleId || 'none'} onValueChange={(v) => handleThresholdChange(index, 'titleId', v === 'none' ? '' : v)}><SelectTrigger><SelectValue placeholder="無"/></SelectTrigger><SelectContent><SelectItem value="none">無</SelectItem>{allTitles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select></div>
                                </div>
                            </div>
                        ))}
                    </div>

                     <Separator />
                    {/* Top Player Rewards */}
                    {[
                        { id: 'yelu', label: '夜鷺', state: topYeluPlayerReward, setter: setTopYeluPlayerReward },
                        { id: 'association', label: '協會', state: topAssociationPlayerReward, setter: setTopAssociationPlayerReward },
                        { id: 'wanderer', label: '流浪者', state: topWandererPlayerReward, setter: setTopWandererPlayerReward },
                    ].map(({ id, label, state, setter }) => {
                        const factionInfo = FACTIONS[id as keyof typeof FACTIONS];
                        return (
                            <div key={id} className="p-4 border rounded-lg space-y-4">
                                <div className="flex items-center justify-between">
                                    <Label htmlFor={`${id}-mvp-enabled`} className="text-base font-semibold flex items-center gap-2" style={{color: factionInfo?.color}}>
                                        <Award className="h-5 w-5"/> {label} 傷害冠軍獎 (MVP)
                                    </Label>
                                    <Switch id={`${id}-mvp-enabled`} checked={state.enabled} onCheckedChange={(c) => setter(s => ({...s, enabled: c}))} />
                                </div>
                                <div className={cn("grid grid-cols-2 gap-4", !state.enabled && "opacity-50 pointer-events-none")}>
                                     <div className="space-y-2">
                                        <Label>榮譽點</Label>
                                        <Input type="number" value={state.honorPoints} onChange={e => setter(s => ({...s, honorPoints: parseInt(e.target.value) || 0}))} />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>貨幣</Label>
                                        <Input type="number" value={state.currency} onChange={e => setter(s => ({...s, currency: parseInt(e.target.value) || 0}))} />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>獎勵道具</Label>
                                         <Select value={state.itemId || 'none'} onValueChange={(v) => setter(s => ({...s, itemId: v === 'none' ? undefined : v}))}>
                                            <SelectTrigger><SelectValue placeholder="無"/></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="none">無</SelectItem>
                                                {allItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-2">
                                        <Label>獎勵稱號</Label>
                                         <Select value={state.titleId || 'none'} onValueChange={(v) => setter(s => ({...s, titleId: v === 'none' ? undefined : v}))}>
                                            <SelectTrigger><SelectValue placeholder="無"/></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="none">無</SelectItem>
                                                {allTitles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>
                            </div>
                        )
                    })}
                </div>
                <DialogFooter>
                    <DialogClose asChild><Button variant="ghost">取消</Button></DialogClose>
                    <Button onClick={handleAward} disabled={isProcessing}>{isProcessing && damageStats !== null ? '結算中...' : '確認發放'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function BattleManagement({ allItems, allTitles }: { allItems: Item[], allTitles: Title[] }) {
    const { toast } = useToast();
    const storage = useStorage();
    const [battleName, setBattleName] = useState('');
    const [yeluMonsters, setYeluMonsters] = useState<Partial<Monster>[]>([]);
    const [associationMonsters, setAssociationMonsters] = useState<Partial<Monster>[]>([]);
    const [commonMonsters, setCommonMonsters] = useState<Partial<Monster>[]>([]);
    const [rewards, setRewards] = useState<EndOfBattleRewards>({ honorPoints: 0, currency: 0, logMessage: '' });
    const [isActionLoading, setIsActionLoading] = useState(false);
    const [allCombatEncounters, setAllCombatEncounters] = useState<CombatEncounter[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [lastEncounterId, setLastEncounterId] = useState<string | null>(null);

    const fetchEncounters = useCallback(async (loadMore = false) => {
        if (!loadMore) {
            setIsLoading(true);
            setAllCombatEncounters([]);
            setLastEncounterId(null);
        } else {
            setIsLoadingMore(true);
        }
        try {
            const result = await getCombatEncountersPaginated({ lastVisibleId: loadMore ? lastEncounterId : null });
            if (result.error) throw new Error(result.error);
            setAllCombatEncounters(prev => loadMore ? [...prev, ...result.encounters] : result.encounters);
            setLastEncounterId(result.lastDocId);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '讀取共鬥歷史失敗', description: e.message });
        } finally {
            setIsLoading(false);
            setIsLoadingMore(false);
        }
    }, [lastEncounterId, toast]);

    useEffect(() => {
        fetchEncounters();
    }, [fetchEncounters]);
    
    const [newMonster, setNewMonster] = useState<Partial<Omit<Monster, 'monsterId' | 'originalHp'>> & { quantity: number }>({ name: '', factionId: 'yelu', hp: 1000, atk: '10+1d6', imageUrl: '', quantity: 1 });
    const [newMonsterImageFile, setNewMonsterImageFile] = useState<File | null>(null);
    const [newMonsterImageSource, setNewMonsterImageSource] = useState<'url' | 'upload'>('url');
    const [isAddingMonster, setIsAddingMonster] = useState(false);
    
    const [isArchiving, setIsArchiving] = useState(false);
    
    const currentBattle = useMemo(() => allCombatEncounters?.[0] && allCombatEncounters[0].status !== 'closed' ? allCombatEncounters[0] : null, [allCombatEncounters]);

    const addMonster = (faction: 'yelu' | 'association' | 'common') => {
        const monsterTemplate: Partial<Monster> = { name: '', imageUrl: '', hp: 1000, atk: '10+1d6', factionId: faction };
        if (faction === 'yelu') setYeluMonsters([...yeluMonsters, monsterTemplate]);
        else if (faction === 'association') setAssociationMonsters([...associationMonsters, monsterTemplate]);
        else setCommonMonsters([...commonMonsters, monsterTemplate]);
    };

    const updateMonsterList = (setter: React.Dispatch<React.SetStateAction<Partial<Monster>[]>>, index: number, field: keyof Monster, value: any) => {
        setter(prev => {
            const updated = [...prev];
            updated[index] = { ...updated[index], [field]: value };
            return updated;
        });
    };
    
    const removeMonsterFromList = (setter: React.Dispatch<React.SetStateAction<Partial<Monster>[]>>, index: number) => {
       setter(prev => prev.filter((_, i) => i !== index));
    }

    const handleCreateBattle = async () => {
        if (!battleName) {
            toast({ variant: 'destructive', title: '錯誤', description: '請為戰場命名。' });
            return;
        }
        const allMonsters = [...yeluMonsters, ...associationMonsters, ...commonMonsters];
        if (allMonsters.length === 0) {
            toast({ variant: 'destructive', title: '錯誤', description: '請至少新增一隻災獸。' });
            return;
        }
        
        setIsActionLoading(true);
        try {
            
            const result = await createBattle({ name: battleName, monsters: allMonsters as Omit<Monster, 'monsterId' | 'originalHp'>[], rewards });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `戰場「${battleName}」已開啟！準備時間 30 分鐘。` });

            setBattleName('');
            setYeluMonsters([]);
            setAssociationMonsters([]);
            setCommonMonsters([]);
            setRewards({ honorPoints: 0, currency: 0, logMessage: '' });
            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '開啟失敗', description: error.message });
        } finally {
            setIsActionLoading(false);
        }
    };
    
    const handleStartBattle = async () => {
        if (!currentBattle) return;
        setIsActionLoading(true);
        try {
            const result = await startBattle(currentBattle.id);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '戰場已正式開始！' });
            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsActionLoading(false);
        }
    }

    const handleEndBattle = async () => {
        if (!currentBattle) return;
        setIsActionLoading(true);
        try {
            const result = await endBattle(currentBattle.id);
            if (result.error) throw new Error(result.error);
            toast({ title: '操作成功', description: result.message, duration: 8000 });
            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsActionLoading(false);
        }
    }
    
    const handleAddMonster = async () => {
        if (!currentBattle || !newMonster.name) {
             toast({ variant: 'destructive', title: '錯誤', description: '請填寫災獸名稱。' });
            return;
        }
        setIsAddingMonster(true);

        let finalImageUrl = newMonster.imageUrl || '';
         if (newMonsterImageSource === 'upload' && newMonsterImageFile) {
            try {
                const filePath = `monsters/${currentBattle.id}/${newMonsterImageFile.name}`;
                const fileRef = ref(storage, filePath);
                await uploadBytes(fileRef, newMonsterImageFile);
                finalImageUrl = await getDownloadURL(fileRef);
            } catch (error: any) {
                toast({ variant: 'destructive', title: '圖片上傳失敗', description: error.message });
                setIsAddingMonster(false);
                return;
            }
        }
        
        try {
            const monstersToAdd: Omit<Monster, 'originalHp' | 'monsterId'>[] = [];
            const quantity = newMonster.quantity || 1;
            for (let i = 0; i < quantity; i++) {
                monstersToAdd.push({
                    name: `${newMonster.name}${quantity > 1 ? ` #${i + 1}` : ''}`,
                    factionId: newMonster.factionId!,
                    hp: newMonster.hp!,
                    atk: newMonster.atk!,
                    imageUrl: finalImageUrl,
                });
            }

            const result = await addMonstersToBattle(currentBattle.id, monstersToAdd);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `已將 ${quantity} 隻「${newMonster.name}」增援至戰場！` });
            
            setNewMonster(prev => ({...prev, name: ''}));
            setNewMonsterImageFile(null);

            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '增援失敗', description: error.message });
        } finally {
            setIsAddingMonster(false);
        }
    };

    const handleManualArchive = async (battleId: string) => {
        setIsArchiving(true);
        try {
            const result = await archiveAndProcessBattleLogs(battleId);
            if (result.error) throw new Error(result.error);
            toast({ title: '操作成功', description: result.message || `戰役 ${battleId} 的日誌已成功封存與結算。`, duration: 8000 });
        } catch (error: any) {
            toast({ variant: 'destructive', title: '手動封存失败', description: error.message });
        } finally {
            setIsArchiving(false);
        }
    };


    const renderMonsterForm = (faction: 'yelu' | 'association' | 'common', monsters: Partial<Monster>[], setter: React.Dispatch<React.SetStateAction<Partial<Monster>[]>>) => {
        const factionInfo = faction === 'common' ? { name: '通用', color: 'hsl(var(--primary))' } : FACTIONS[faction];
        return (
            <Card style={{borderColor: factionInfo.color}}>
                <CardHeader className="flex-row items-center justify-between">
                    <CardTitle style={{color: factionInfo.color}}>{factionInfo.name} 災獸</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => addMonster(faction)}><Plus className="h-4 w-4 mr-2" />新增</Button>
                </CardHeader>
                <CardContent className="space-y-4">
                    {monsters.map((monster, index) => (
                        <div key={index} className="p-4 border rounded-md space-y-3 relative bg-card/50">
                            <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-7 w-7 text-muted-foreground" onClick={() => removeMonsterFromList(setter, index)}><X className="h-4 w-4"/></Button>
                            <div className="space-y-1">
                                <Label>災獸名稱</Label>
                                <Input value={monster.name} onChange={(e) => updateMonsterList(setter, index, 'name', e.target.value)} />
                            </div>
                             <div className="space-y-1">
                                <Label>圖片網址</Label>
                                <Input value={monster.imageUrl} onChange={(e) => updateMonsterList(setter, index, 'imageUrl', e.target.value)} />
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1">
                                    <Label>HP</Label>
                                    <Input type="number" value={monster.hp} onChange={(e) => updateMonsterList(setter, index, 'hp', parseInt(e.target.value))} />
                                </div>
                                <div className="space-y-1">
                                    <Label>ATK (格式: 20+1d10)</Label>
                                    <Input value={monster.atk} onChange={(e) => updateMonsterList(setter, index, 'atk', e.target.value)} />
                                </div>
                            </div>
                        </div>
                    ))}
                    {monsters.length === 0 && <p className="text-sm text-muted-foreground text-center py-4">此分類尚無災獸</p>}
                </CardContent>
            </Card>
        )
    }

    return (
        <div>
            <h3 className="text-lg font-semibold">共鬥管理</h3>
            <p className="text-muted-foreground mt-2">
                開啟新的共鬥戰場，設定災獸屬性，並查看過去的戰鬥紀錄。
            </p>
            {isLoading ? <Skeleton className="h-48 w-full mt-4" /> : currentBattle && currentBattle.status !== 'ended' && (
              <Card className="mt-4 border-primary">
                  <CardHeader>
                      <CardTitle>當前戰場：{currentBattle.name}</CardTitle>
                      <CardDescription>
                          狀態：<Badge variant={currentBattle.status === 'active' ? 'destructive' : 'secondary'}>{currentBattle.status}</Badge>
                      </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                        <div>
                             <h4 className="font-semibold mb-2">災獸資訊</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {currentBattle.monsters.map((monster, i) => (
                                    <div key={monster.monsterId} className="flex justify-between items-center text-sm p-2 border rounded-md">
                                        <span>{monster.name} ({monster.factionId})</span>
                                        <span className="font-mono text-muted-foreground">HP: {monster.hp} / ATK: {monster.atk}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                         <Dialog>
                            <DialogTrigger asChild>
                                <Button variant="outline"><Plus className="h-4 w-4 mr-2"/>增援災獸</Button>
                            </DialogTrigger>
                            <DialogContent>
                                <DialogHeader><DialogTitle>新增災獸至目前戰場</DialogTitle></DialogHeader>
                                <div className="space-y-4 py-4">
                                    <div className="space-y-2"><Label>災獸名稱</Label><Input value={newMonster.name} onChange={e => setNewMonster({...newMonster, name: e.target.value})}/></div>
                                     <div className="space-y-2"><Label>數量</Label><Input type="number" value={newMonster.quantity} onChange={e => setNewMonster({...newMonster, quantity: parseInt(e.target.value) || 1})}/></div>
                                    <div className="space-y-2">
                                        <Label>圖片</Label>
                                        <Tabs value={newMonsterImageSource} onValueChange={v => setNewMonsterImageSource(v as any)} className="w-full">
                                          <TabsList className="grid w-full grid-cols-2">
                                            <TabsTrigger value="url">網址</TabsTrigger>
                                            <TabsTrigger value="upload">上傳</TabsTrigger>
                                          </TabsList>
                                          <TabsContent value="url" className="mt-2">
                                            <Input value={newMonster.imageUrl} onChange={e => setNewMonster({...newMonster, imageUrl: e.target.value})}/>
                                          </TabsContent>
                                          <TabsContent value="upload" className="mt-2">
                                            <Input type="file" accept="image/*" onChange={e => setNewMonsterImageFile(e.target.files?.[0] || null)} />
                                          </TabsContent>
                                        </Tabs>
                                    </div>
                                    <div className="space-y-2"><Label>HP</Label><Input type="number" value={newMonster.hp} onChange={e => setNewMonster({...newMonster, hp: parseInt(e.target.value)})}/></div>
                                    <div className="space-y-2"><Label>ATK (格式: 20+1d10)</Label><Input value={newMonster.atk} onChange={e => setNewMonster({...newMonster, atk: e.target.value})}/></div>
                                    <div className="space-y-2"><Label>所屬陣營</Label>
                                     <Select value={newMonster.factionId} onValueChange={(v) => setNewMonster({ ...newMonster, factionId: v as any })}>
                                        <SelectTrigger><SelectValue/></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="yelu">夜鷺</SelectItem>
                                            <SelectItem value="association">協會</SelectItem>
                                            <SelectItem value="common">通用</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    </div>
                                </div>
                                <DialogFooter>
                                    <DialogClose asChild><Button variant="ghost">取消</Button></DialogClose>
                                    <Button onClick={handleAddMonster} disabled={isAddingMonster}>{isAddingMonster ? '新增中...' : '確認新增'}</Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                    </div>
                  </CardContent>
                  <CardFooter className="gap-2">
                        {currentBattle.status === 'preparing' && (
                            <Button onClick={handleStartBattle} disabled={isActionLoading} variant="destructive">手動開始戰鬥</Button>
                        )}
                         <AlertDialog>
                            <AlertDialogTrigger asChild>
                                <Button variant="destructive" disabled={isActionLoading}>結束戰場並發放獎勵</Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                <AlertDialogTitle>確認結束戰場？</AlertDialogTitle>
                                <AlertDialogDescription>此操作將會結束當前戰場，封存日誌並發放獎勵。此動作無法復原。</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                <AlertDialogCancel>取消</AlertDialogCancel>
                                <AlertDialogAction onClick={handleEndBattle}>確認結束</AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                  </CardFooter>
              </Card>
            )}
            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>開啟新戰場</CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                    <div className="space-y-2">
                        <Label htmlFor="battle-name">戰場名稱</Label>
                        <Input id="battle-name" value={battleName} onChange={(e) => setBattleName(e.target.value)} placeholder="例如：月度BOSS戰、緊急討伐任務"/>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                        {renderMonsterForm('yelu', yeluMonsters, setYeluMonsters)}
                        {renderMonsterForm('association', associationMonsters, setAssociationMonsters)}
                        {renderMonsterForm('common', commonMonsters, setCommonMonsters)}
                    </div>
                    <div>
                        <Label className="text-base font-semibold">結束戰場獎勵</Label>
                        <div className="p-4 mt-2 border rounded-lg space-y-4">
                           <div className="space-y-2">
                             <Label>活動日誌訊息</Label>
                             <Input placeholder="例如：成功討伐ＯＯＯ獎勵" value={rewards.logMessage} onChange={e => setRewards(r => ({ ...r, logMessage: e.target.value }))} />
                           </div>
                           <div className="grid grid-cols-2 gap-4">
                               <div className="space-y-2">
                                <Label>榮譽點</Label>
                                <Input type="number" value={rewards.honorPoints} onChange={e => setRewards(r => ({ ...r, honorPoints: parseInt(e.target.value) || 0}))} />
                               </div>
                               <div className="space-y-2">
                                <Label>貨幣</Label>
                                <Input type="number" value={rewards.currency} onChange={e => setRewards(r => ({ ...r, currency: parseInt(e.target.value) || 0}))} />
                               </div>
                           </div>
                             <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>獎勵道具 (選填)</Label>
                                    <Select onValueChange={v => setRewards(r => ({...r, itemId: v === 'none' ? undefined : v}))}>
                                        <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                        <SelectContent><SelectItem value="none">無</SelectItem>{allItems?.map(i => <SelectItem value={i.id} key={i.id}>{i.name}</SelectItem>)}</SelectContent>
                                    </Select>
                                </div>
                                 <div className="space-y-2">
                                    <Label>獎勵称號 (選填)</Label>
                                     <Select onValueChange={v => setRewards(r => ({...r, titleId: v === 'none' ? undefined : v}))}>
                                        <SelectTrigger><SelectValue placeholder="選擇稱號"/></SelectTrigger>
                                        <SelectContent><SelectItem value="none">無</SelectItem>{allTitles?.map(t => <SelectItem value={t.id} key={t.id}>{t.name}</SelectItem>)}</SelectContent>
                                    </Select>
                                </div>
                           </div>
                        </div>
                    </div>
                </CardContent>
                <CardFooter>
                    <Button onClick={handleCreateBattle} disabled={isActionLoading || (!!currentBattle && currentBattle.status !== 'ended')} className="w-full">
                        {isActionLoading ? "開啟中..." : (!!currentBattle && currentBattle.status !== 'ended') ? '有戰場正在進行中' : "確認并開啟戰場"}
                    </Button>
                </CardFooter>
            </Card>

            <div className="mt-8">
                 <h3 className="text-lg font-semibold flex items-center gap-2 mb-4"><History /> 歷史戰場紀錄</h3>
                 <div className="border rounded-md">
                     <Table>
                        <TableHeader><TableRow><TableHead>名稱</TableHead><TableHead>狀態</TableHead><TableHead>開始時間</TableHead><TableHead>結束時間</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                        <TableBody>
                            {isLoading ? <TableRow><TableCell colSpan={5}><Skeleton className="w-full h-10"/></TableCell></TableRow>
                            : allCombatEncounters && allCombatEncounters.length > 0 ? allCombatEncounters.map(b => (
                                <TableRow key={b.id}>
                                    <TableCell>{b.name}</TableCell>
                                    <TableCell><Badge variant={b.status === 'ended' ? 'outline' : 'default'}>{b.status}</Badge></TableCell>
                                    <TableCell>{b.startTime ? new Date(b.startTime).toLocaleString() : '-'}</TableCell>
                                    <TableCell>{b.endTime ? new Date(b.endTime).toLocaleString() : '-'}</TableCell>
                                    <TableCell className="space-x-2">
                                        <Dialog>
                                            <DialogTrigger asChild>
                                                <Button variant="ghost" size="sm">查看 Log</Button>
                                            </DialogTrigger>
                                            <BattleLogViewer battleId={b.id} battleName={b.name}/>
                                        </Dialog>
                                         {b.status === 'ended' && (
                                            <DamageRewardDialog battleId={b.id} battleName={b.name} allItems={allItems} allTitles={allTitles} onAwarded={fetchEncounters} />
                                        )}
                                        <Button variant="outline" size="sm" onClick={() => handleManualArchive(b.id)} disabled={isArchiving}>
                                          <Archive className="h-4 w-4 mr-2" />
                                          {isArchiving ? '處理中' : '手動封存/結算'}
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            )) : <TableRow><TableCell colSpan={5} className="h-24 text-center">沒有任何歷史戰場紀錄</TableCell></TableRow>}
                        </TableBody>
                     </Table>
                 </div>
                 {lastEncounterId && (
                    <div className="flex justify-center mt-4">
                        <Button onClick={() => fetchEncounters(true)} disabled={isLoadingMore}>
                            {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}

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
      setItems(data.items || []);
      setTitles(data.titles || []);
      setTaskTypes(data.taskTypes || []);
      setCraftRecipes(data.craftRecipes || []);
      setSkills(data.skills || []);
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
            <TabsList className="flex flex-wrap h-auto sm:grid sm:h-auto sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-10">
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
              <TabsContent value="store">
                 <StoreManagement
                    items={items}
                    titles={titles}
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
                    users={users}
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
```

This looks correct. I've moved the components and their related helpers/constants to their own files and updated the main admin page to import them.好的，我們繼續進行後台頁面的重構。這次我會將 `TaskManagement`、`StoreManagement` 和 `CraftingManagement` 三個大型功能區塊拆分到它們各自的檔案中。

**我的執行計畫：**

1.  **建立 `TaskManagement.tsx`**：
    *   我會建立 `src/app/dashboard/admin/components/TaskManagement.tsx`。
    *   `TaskManagement` 和 `TaskTypeEditor` 兩個元件，以及它們所需的所有 imports（UI 元件、型別、Server Actions）都會被完整地搬移到這個新檔案。

2.  **建立 `StoreManagement.tsx`**：
    *   我會建立 `src/app/dashboard/admin/components/StoreManagement.tsx`。
    *   `StoreManagement`、`ItemEditor` 元件，以及它們相依的 `formatEffect` 函式和 `itemTypeTranslations` 常數都會被移入此檔案。

3.  **建立 `CraftingManagement.tsx`**：
    *   我會建立 `src/app/dashboard/admin/components/CraftingManagement.tsx`。
    *   `CraftingManagement` 和 `RecipeEditor` 兩個元件將會被移到這個新檔案中。

4.  **清理並更新 `admin/page.tsx`**：
    *   我會從主管理頁面中移除所有已經被抽離的元件程式碼。
    *   接著，我會加入新的 `import` 語句，來引入這些剛剛建立的、更模組化的元件。

這個重構過程將大幅簡化原本龐大的 `page.tsx` 檔案，讓每個功能區塊都變得獨立且易於管理，同時不會影響現有功能。

<changes>
  <description>Refactor admin page by extracting Task, Store, and Crafting management components into separate files for better modularity. This is Phase 2 of the refactoring process.</description>
  <change>
    <file>src/app/dashboard/admin/page.tsx</file>
    <content><![CDATA['use client';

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
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useState, useEffect, useMemo, useCallback } from 'react';
import { getAdminStaticData } from '@/app/actions/get-admin-data-paginated';
import { FACTIONS, RACES } from '@/lib/game-data';
import { RefreshCw, Hammer, PackagePlus, Wrench, History, Award, KeyRound, BarChart, Archive, RotateCcw, Bell, ShieldCheck, Swords, Sparkles, Trophy, Loader2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import type { User, TaskType, Item, CraftRecipe, Skill, SkillEffect, SkillEffectType, Title, CombatEncounter, CombatLog, EndOfBattleRewards, AdminNotification, StatKey } from '@/lib/types';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Terminal } from 'lucide-react';
import { updateSkill } from '@/app/actions/update-skill';
import { updateTitle } from '@/app/actions/update-title';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Badge } from '@/components/ui/badge';
import { distributeRewards, FilterCriteria } from '@/app/actions/distribute-rewards';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDoc, useFirestore, useMemoFirebase, useCollection, useUser } from '@/firebase';
import { doc, collection, query, orderBy, limit, writeBatch, Timestamp } from 'firebase/firestore';
import { createBattle, startBattle, endBattle, addMonstersToBattle } from '@/app/actions/create-battle';
import { getBattleLogs } from '@/app/actions/get-battle-logs';
import { awardBattleDamageRewards } from '@/app/actions/award-battle-damage-rewards';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { archiveAndProcessBattleLogs } from '@/app/actions/archive-battle-logs';
import { getCombatEncountersPaginated } from '@/app/actions/get-admin-data-paginated';
import AdminNotifications from './components/AdminNotifications';
import AccountApproval from './components/AccountApproval';
import TaskManagement from './components/TaskManagement';
import StoreManagement from './components/StoreManagement';
import CraftingManagement from './components/CraftingManagement';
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
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { useStorage } from '@/firebase';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Edit, Plus, X } from 'lucide-react';


const statKeyOptions: { label: string; value: StatKey }[] = [
    { label: '累計繳交任務數', value: 'task_submitted_count' },
    { label: '現有榮譽點數', value: 'honor_points' },
    { label: '生涯累積貨幣', value: 'currency_accumulated' },
    { label: '共鬥參與次數', value: 'combat_participation_count' },
    { label: '共鬥總攻擊次數', value: 'combat_action_count' },
    { label: '共鬥累積總傷害', value: 'combat_total_damage' },
    { label: '共鬥倒下次數', value: 'combat_death_count' },
    { label: '完成主線任務數', value: 'task_type_main_count' },
    { label: '完成支線任務數', value: 'task_type_side_count' },
];

const skillEffectTypes: { value: SkillEffectType; label: string; requiresItem: boolean }[] = [
    { value: 'hp_recovery', label: '恢復HP', requiresItem: false },
    { value: 'direct_damage', label: '造成直接傷害', requiresItem: false },
    { value: 'atk_buff', label: '增加攻擊倍率(%)', requiresItem: false },
    { value: 'def_buff', label: '增加防禦倍率(%)', requiresItem: false },
    { value: 'hp_cost', label: '扣除HP', requiresItem: false },
    { value: 'probabilistic_damage', label: '機率傷害', requiresItem: false },
];

function formatSkillEffects(effects: SkillEffect[]): string {
    if (!effects || effects.length === 0) return '無';
    return effects.map(e => {
        const typeLabel = skillEffectTypes.find(t => t.value === e.effectType)?.label || e.effectType;
        if (e.effectType === 'probabilistic_damage') {
            return `${e.probability}%機率造成 ${e.value} 傷害`;
        }
        return `${typeLabel}: ${e.value}`;
    }).join(', ');
}


function SkillEditor({
    skill,
    onSave,
    onCancel,
    isSaving,
    owner,
}: {
    skill: Partial<Skill>;
    onSave: (skill: Partial<Skill>) => void;
    onCancel: () => void;
    isSaving: boolean;
    owner: { factionId: string; raceId: string };
}) {
    const { toast } = useToast();
    const [editedSkill, setEditedSkill] = useState<Partial<Skill>>({
        ...skill,
        factionId: owner.factionId,
        raceId: owner.raceId,
        effects: skill.effects || [],
    });

    const handleEffectChange = (index: number, field: keyof SkillEffect, value: any) => {
        const newEffects = [...(editedSkill.effects || [])];
        const effect = { ...newEffects[index] };
        
        (effect as any)[field] = value;

        // Reset irrelevant fields when effectType changes
        if (field === 'effectType') {
            if (value !== 'probabilistic_damage') {
                delete effect.probability;
            }
            if (value !== 'atk_buff' && value !== 'def_buff') {
                delete effect.duration;
            }
            if (value === 'probabilistic_damage' && !effect.probability) {
                effect.probability = 100;
            }
        }

        newEffects[index] = effect;
        setEditedSkill({ ...editedSkill, effects: newEffects });
    };

    const addEffect = () => {
        const newEffect: SkillEffect = { effectType: 'hp_recovery', value: '0' };
        setEditedSkill({ ...editedSkill, effects: [...(editedSkill.effects || []), newEffect] });
    };

    const removeEffect = (index: number) => {
        setEditedSkill({ ...editedSkill, effects: editedSkill.effects?.filter((_, i) => i !== index) });
    };
    
    const handleSave = () => {
        if (!editedSkill.id || !editedSkill.name) {
            toast({ variant: 'destructive', title: '錯誤', description: '技能 ID 和名稱為必填項目。'});
            return;
        }
        onSave(editedSkill);
    };

    return (
        <Card className="mt-4 bg-muted/30">
            <CardHeader>
                <CardTitle>{skill.id ? '編輯技能' : '新增技能'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-2">
                        <Label>ID (英文，不可重複)</Label>
                        <Input value={editedSkill.id || ''} onChange={e => setEditedSkill({ ...editedSkill, id: e.target.value })} disabled={!!skill.id} placeholder="skill-001" />
                    </div>
                    <div className="space-y-2">
                        <Label>名稱</Label>
                        <Input value={editedSkill.name || ''} onChange={e => setEditedSkill({ ...editedSkill, name: e.target.value })} placeholder="技能名稱" />
                    </div>
                    <div className="md:col-span-2 space-y-2">
                        <Label>描述</Label>
                        <Input value={editedSkill.description || ''} onChange={e => setEditedSkill({ ...editedSkill, description: e.target.value })} placeholder="技能效果說明" />
                    </div>
                    <div className="space-y-2">
                        <Label>冷卻回合</Label>
                        <Input type="number" value={editedSkill.cooldown || 0} onChange={e => setEditedSkill({ ...editedSkill, cooldown: parseInt(e.target.value) || 0 })} />
                    </div>
                </div>

                <div className="space-y-4">
                    <div className="flex justify-between items-center">
                        <Label>效果</Label>
                        <Button size="sm" variant="outline" onClick={addEffect}><Plus className="mr-2 h-4 w-4" />新增效果</Button>
                    </div>
                    {(editedSkill.effects || []).map((effect, index) => (
                        <div key={index} className="p-3 border rounded-md bg-background/50 space-y-3 relative">
                            <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-6 w-6" onClick={() => removeEffect(index)}><X className="h-4 w-4" /></Button>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <Select value={effect.effectType} onValueChange={(v) => handleEffectChange(index, 'effectType', v)}>
                                    <SelectTrigger><SelectValue placeholder="效果類型" /></SelectTrigger>
                                    <SelectContent>
                                        {skillEffectTypes.map(type => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}
                                    </SelectContent>
                                </Select>
                                {effect.effectType === 'probabilistic_damage' && (
                                    <Input type="number" placeholder="機率 (0-100)%" value={effect.probability || ''} onChange={e => handleEffectChange(index, 'probability', parseInt(e.target.value))} />
                                )}
                            </div>
                            <Input placeholder="數值 (e.g. 1.5, -10, 2d6)" value={effect.value || ''} onChange={e => handleEffectChange(index, 'value', e.target.value)} />
                            {(effect.effectType === 'atk_buff' || effect.effectType === 'def_buff') && (
                                <Input type="number" placeholder="持續回合數 (選填)" value={effect.duration || ''} onChange={e => handleEffectChange(index, 'duration', parseInt(e.target.value))} />
                            )}
                        </div>
                    ))}
                </div>
            </CardContent>
            <CardFooter className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onCancel}>取消</Button>
                <Button onClick={handleSave} disabled={isSaving}>{isSaving ? "儲存中..." : "儲存"}</Button>
            </CardFooter>
        </Card>
    );
}


function SkillManagement({
  skills,
  onSkillUpdated,
  isLoading,
}: {
  skills: Skill[];
  onSkillUpdated: (skill: Partial<Skill> & { _delete?: boolean }) => void;
  isLoading: boolean;
}) {
    const { toast } = useToast();
    const [isSaving, setIsSaving] = useState(false);
    const [editingSkill, setEditingSkill] = useState<Partial<Skill> | null>(null);
    const [activeFactionTab, setActiveFactionTab] = useState<string>('yelu');
    const [activeRaceTab, setActiveRaceTab] = useState<string>('corruptor');

    const handleFactionTabChange = (value: string) => {
        setActiveFactionTab(value);
        setEditingSkill(null);
        setActiveRaceTab(Object.keys(RACES)[0]); 
    };
    
    const handleRaceTabChange = (value: string) => {
        setActiveRaceTab(value);
        setEditingSkill(null);
    };

    const handleSave = async (skillData: Partial<Skill> & { _delete?: boolean }) => {
        setIsSaving(true);
        try {
            const result = await updateSkill(skillData);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '技能已儲存。' });
            setEditingSkill(null);
            onSkillUpdated(skillData);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '儲存失败', description: e.message });
        } finally {
            setIsSaving(false);
        }
    };

    const currentSkills = useMemo(() => {
        return skills.filter(skill => skill.factionId === activeFactionTab && skill.raceId === activeRaceTab);
    }, [skills, activeFactionTab, activeRaceTab]);
    

    return (
        <div>
            <div className="flex justify-between items-center mb-4">
                <div>
                    <h3 className="text-lg font-semibold">技能管理</h3>
                    <p className="text-muted-foreground mt-1 text-sm">管理不同陣營和種族的可用技能。</p>
                </div>
                 <Button onClick={() => setEditingSkill({ cooldown: 0, effects: [] })} disabled={!!editingSkill}>新增技能</Button>
            </div>
            
            <Tabs value={activeFactionTab} onValueChange={handleFactionTabChange}>
                <TabsList className="grid w-full grid-cols-3">
                     {Object.values(FACTIONS).map(tab => (
                        <TabsTrigger key={tab.id} value={tab.id}>{tab.name}</TabsTrigger>
                    ))}
                </TabsList>
            </Tabs>

            <Tabs value={activeRaceTab} onValueChange={handleRaceTabChange} className="mt-4">
                <TabsList className="grid w-full grid-cols-3">
                    {Object.values(RACES).map(tab => (
                        <TabsTrigger key={tab.id} value={tab.id}>{tab.name}</TabsTrigger>
                    ))}
                </TabsList>
            </Tabs>
            
            {editingSkill && (
                <SkillEditor
                    skill={editingSkill}
                    onSave={handleSave}
                    onCancel={() => setEditingSkill(null)}
                    isSaving={isSaving}
                    owner={{factionId: activeFactionTab, raceId: activeRaceTab}}
                />
            )}

            <div className="border rounded-md mt-4">
                <Table>
                    <TableHeader><TableRow><TableHead>名稱</TableHead><TableHead>效果</TableHead><TableHead>冷卻</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                    <TableBody>
                        {isLoading ? (
                            <TableRow><TableCell colSpan={4}><Skeleton className="h-8 w-full"/></TableCell></TableRow>
                        ) : currentSkills.length > 0 ? (
                            currentSkills.map(skill => (
                                <TableRow key={skill.id}>
                                    <TableCell>{skill.name}</TableCell>
                                    <TableCell className="text-xs truncate max-w-xs">{formatSkillEffects(skill.effects)}</TableCell>
                                    <TableCell>{skill.cooldown}</TableCell>
                                    <TableCell>
                                        <Button variant="ghost" size="icon" onClick={() => setEditingSkill(skill)}><Edit className="h-4 w-4"/></Button>
                                        <AlertDialog>
                                            <AlertDialogTrigger asChild><Button variant="ghost" size="icon" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4"/></Button></AlertDialogTrigger>
                                            <AlertDialogContent>
                                                <AlertDialogHeader><AlertDialogTitle>確認刪除</AlertDialogTitle><AlertDialogDescription>您確定要刪除「{skill.name}」嗎？</AlertDialogDescription></AlertDialogHeader>
                                                <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={() => handleSave({...skill, _delete: true})}>刪除</AlertDialogAction></AlertDialogFooter>
                                            </AlertDialogContent>
                                        </AlertDialog>
                                    </TableCell>
                                </TableRow>
                            ))
                        ) : (
                            <TableRow><TableCell colSpan={4} className="h-24 text-center">此分類尚無技能</TableCell></TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}

function TitleEditor({ title, items, onSave, onCancel, isSaving }: { title: Partial<Title>, items: Item[], onSave: (data: Partial<Title>) => void, onCancel: () => void, isSaving: boolean }) {
    const { toast } = useToast();
    const [editedTitle, setEditedTitle] = useState<Partial<Title>>(title);

    const handleSave = () => {
        if (!editedTitle.id || !editedTitle.name) {
            toast({ variant: 'destructive', title: '錯誤', description: 'ID 和名稱為必填項。' });
            return;
        }
        onSave(editedTitle);
    };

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


function TitleManagement({
  titles,
  items,
  onTitleUpdated,
  isLoading,
}: {
  titles: Title[];
  items: Item[];
  onTitleUpdated: (title: Partial<Title> & { _delete?: boolean }) => void;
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
            onTitleUpdated(titleData);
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
                                    <TableCell className="text-xs">TODO</TableCell>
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

function RewardDistribution({ users, items, titles, isLoading, onRefreshUsers }: { users: User[], items: Item[], titles: Title[], isLoading: boolean, onRefreshUsers: () => void }) {
    const { toast } = useToast();
    const [mode, setMode] = useState<'filter' | 'single'>('filter');
    const [filters, setFilters] = useState<FilterCriteria>({});
    const [rewards, setRewards] = useState({ honorPoints: 0, currency: 0, itemId: '', titleId: '', logMessage: '' });
    const [selectedUser, setSelectedUser] = useState<string>('');
    const [preview, setPreview] = useState<{ count: number; users: { id: string; roleName: string }[] } | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);

    const handleReset = () => {
        setFilters({});
        setRewards({ honorPoints: 0, currency: 0, itemId: '', titleId: '', logMessage: '' });
        setSelectedUser('');
        setPreview(null);
        toast({ title: '已重設', description: '所有篩選和獎勵條件都已清空。' });
    };

    const handlePreview = async () => {
        setIsProcessing(true);
        setPreview(null);
        try {
            const payload = {
                targetUserIds: mode === 'single' ? (selectedUser ? [selectedUser] : []) : undefined,
                filters: mode === 'filter' ? filters : undefined,
                rewards: { logMessage: "Preview" },
            };
            
            if (mode === 'single' && !selectedUser) {
                toast({ variant: 'destructive', title: '錯誤', description: '請選擇一位玩家。'});
                setIsProcessing(false);
                return;
            }
            
            const result = await distributeRewards(payload);
            if (result.error) throw new Error(result.error);
            
            if (!result.processedUsers || result.processedUsers.length === 0) {
                 toast({ variant: 'default', title: '預覽結果', description: '沒有任何玩家符合條件。'});
                 setPreview({ count: 0, users: [] });
            } else {
                setPreview({
                    count: result.processedCount || 0,
                    users: result.processedUsers || [],
                });
            }
        } catch (e: any) {
            toast({ variant: 'destructive', title: '預覽失敗', description: e.message });
        } finally {
            setIsProcessing(false);
        }
    };

    const handleDistribute = async () => {
        if (!rewards.logMessage) {
            toast({ variant: 'destructive', title: '錯誤', description: '請輸入獎勵發放的日誌訊息。' });
            return;
        }

        const userIdsToDistribute = mode === 'single' 
            ? (selectedUser ? [selectedUser] : []) 
            : (preview?.users.map(u => u.id) || []);

        if (userIdsToDistribute.length === 0) {
            toast({ variant: 'destructive', title: '錯誤', description: '沒有指定任何發放對象。' });
            return;
        }

        setIsProcessing(true);
        try {
            const result = await distributeRewards({
                targetUserIds: userIdsToDistribute,
                rewards: {
                    honorPoints: rewards.honorPoints || undefined,
                    currency: rewards.currency || undefined,
                    itemId: rewards.itemId || undefined,
                    titleId: rewards.titleId || undefined,
                    logMessage: rewards.logMessage,
                },
            });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `已向 ${result.processedCount} 位玩家發放獎勵。` });
            handleReset();
            onRefreshUsers();
        } catch (e: any) {
            toast({ variant: 'destructive', title: '發放失敗', description: e.message });
        } finally {
            setIsProcessing(false);
        }
    };
    
    if (isLoading) return <Skeleton className="w-full h-64" />;

    return (
        <div>
            <h3 className="text-lg font-semibold">特殊獎勵發放</h3>
            <p className="text-muted-foreground mt-1 text-sm">
                使用複合篩選條件或指定單一玩家來發放獎勵。
            </p>
            
            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>1. 選擇目標</CardTitle>
                </CardHeader>
                <CardContent>
                    <RadioGroup value={mode} onValueChange={(v) => { setMode(v as any); setFilters({}); setPreview(null); setSelectedUser('') }} className="mb-4">
                        <div className="flex items-center space-x-2"><RadioGroupItem value="filter" id="filter" /><Label htmlFor="filter">複合篩選</Label></div>
                        <div className="flex items-center space-x-2"><RadioGroupItem value="single" id="single" /><Label htmlFor="single">指定單一玩家</Label></div>
                    </RadioGroup>
                    
                    {mode === 'filter' && (
                        <div className="p-4 border rounded-md bg-muted/30 grid grid-cols-1 md:grid-cols-2 gap-4">
                           {/* Filters */}
                            <Select onValueChange={v => setFilters(f => ({ ...f, factionId: v === 'all' ? undefined : v }))} value={filters.factionId || 'all'}>
                                <SelectTrigger><SelectValue placeholder="所有陣營" /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">所有陣營</SelectItem>
                                    {Object.values(FACTIONS).map(f => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                             <Select onValueChange={v => setFilters(f => ({ ...f, raceId: v === 'all' ? undefined : v }))} value={filters.raceId || 'all'}>
                                <SelectTrigger><SelectValue placeholder="所有種族" /></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="all">所有種族</SelectItem>
                                    {Object.values(RACES).map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">榮譽點 &gt;=</Label>
                                <Input type="number" placeholder="數量" value={filters.honorPoints_val ?? ''} onChange={e => setFilters(f => ({...f, honorPoints_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                             <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">累計貨幣 &gt;=</Label>
                                <Input type="number" placeholder="數量" value={filters.currency_val ?? ''} onChange={e => setFilters(f => ({...f, currency_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                             <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">任務數 &gt;=</Label>
                                <Input type="number" placeholder="數量" value={filters.taskCount_val ?? ''} onChange={e => setFilters(f => ({...f, taskCount_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">共鬥次數 &gt;=</Label>
                                <Input type="number" placeholder="次數" value={filters.participatedBattleCount_val ?? ''} onChange={e => setFilters(f => ({...f, participatedBattleCount_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">倒下次數 &gt;=</Label>
                                <Input type="number" placeholder="次數" value={filters.hpZeroCount_val ?? ''} onChange={e => setFilters(f => ({...f, hpZeroCount_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                             <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">使用道具</Label>
                                <Select onValueChange={v => setFilters(f => ({ ...f, itemUse_id: v === 'none' ? undefined : v as any}))} value={filters.itemUse_id || 'none'}>
                                  <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">無</SelectItem>
                                    {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                                <Label className="shrink-0 whitespace-nowrap">&gt;=</Label>
                                <Input type="number" placeholder="次數" value={filters.itemUse_val ?? ''} onChange={e => setFilters(f => ({...f, itemUse_val: e.target.value === '' ? undefined : parseInt(e.target.value)}))}/>
                            </div>
                            <div className="flex gap-2 items-center">
                                <Label className="shrink-0 whitespace-nowrap">持有道具</Label>
                                <Select onValueChange={v => setFilters(f => ({ ...f, itemHold_id: v === 'none' ? undefined : v }))} value={filters.itemHold_id || 'none'}>
                                  <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">無</SelectItem>
                                    {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                  </SelectContent>
                                </Select>
                            </div>
                             <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4 items-center p-2 border rounded-md">
                                <div className="md:col-span-2">
                                    <Label className="font-semibold">任務提交日期範圍</Label>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="start-date" className="text-xs">開始日期</Label>
                                    <Input
                                        id="start-date"
                                        type="date"
                                        value={filters.taskSubmissionDateRange?.start || ''}
                                        onChange={e => setFilters(f => ({ ...f, taskSubmissionDateRange: { start: e.target.value, end: f.taskSubmissionDateRange?.end || '' } }))}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="end-date" className="text-xs">結束日期</Label>
                                    <Input
                                        id="end-date"
                                        type="date"
                                        value={filters.taskSubmissionDateRange?.end || ''}
                                        onChange={e => setFilters(f => ({ ...f, taskSubmissionDateRange: { start: f.taskSubmissionDateRange?.start || '', end: e.target.value } }))}
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                    {mode === 'single' && (
                        <Select onValueChange={setSelectedUser} value={selectedUser}>
                            <SelectTrigger><SelectValue placeholder="選擇一個玩家..." /></SelectTrigger>
                            <SelectContent>
                                {users.map(u => <SelectItem key={u.id} value={u.id}>{u.roleName}</SelectItem>)}
                            </SelectContent>
                        </Select>
                    )}
                </CardContent>
            </Card>

            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>2. 設定獎勵內容</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="flex gap-2 items-center">
                        <Label className="shrink-0">活動日誌訊息</Label>
                        <Input placeholder="例如：新年紅包" value={rewards.logMessage} onChange={e => setRewards(r => ({ ...r, logMessage: e.target.value }))} />
                    </div>
                     <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                             <Label>榮譽點</Label>
                             <Input type="number" value={rewards.honorPoints} onChange={e => setRewards(r => ({ ...r, honorPoints: parseInt(e.target.value) || 0}))} />
                        </div>
                        <div className="space-y-2">
                             <Label>貨幣</Label>
                             <Input type="number" value={rewards.currency} onChange={e => setRewards(r => ({ ...r, currency: parseInt(e.target.value) || 0}))} />
                        </div>
                         <div className="space-y-2">
                            <Label>道具</Label>
                            <Select onValueChange={v => setRewards(r => ({ ...r, itemId: v === 'none' ? '' : v}))} value={rewards.itemId || 'none'}>
                                <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="none">無</SelectItem>
                                    {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                         </div>
                         <div className="space-y-2">
                            <Label>稱號</Label>
                            <Select onValueChange={v => setRewards(r => ({ ...r, titleId: v === 'none' ? '' : v}))} value={rewards.titleId || 'none'}>
                                <SelectTrigger><SelectValue placeholder="選擇稱號"/></SelectTrigger>
                                <SelectContent>
                                     <SelectItem value="none">無</SelectItem>
                                     {titles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                         </div>
                     </div>
                </CardContent>
            </Card>

             <Card className="mt-4">
                <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>3. 預覽與發放</CardTitle>
                    <Button variant="ghost" size="icon" onClick={handleReset}><RotateCcw className="h-4 w-4" /></Button>
                </CardHeader>
                <CardContent>
                    <Button onClick={handlePreview} disabled={isProcessing} className="w-full">
                        {isProcessing && !preview ? '預覽中...' : '預覽發放對象'}
                    </Button>
                    {preview && (
                        <div className="mt-4 p-4 border rounded-md">
                            <h4 className="font-semibold">預覽結果：共 {preview.count} 位玩家</h4>
                            {preview.count > 0 ? (
                                <>
                                <ScrollArea className="h-40 mt-2">
                                    <ul className="text-sm text-muted-foreground list-disc pl-5">
                                        {preview.users.map(u => <li key={u.id}>{u.roleName}</li>)}
                                    </ul>
                                </ScrollArea>
                                <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                        <Button variant="destructive" className="w-full mt-4" disabled={isProcessing}>確認發放</Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                        <AlertDialogHeader>
                                            <AlertDialogTitle>您確定要發放獎勵嗎？</AlertDialogTitle>
                                            <AlertDialogDescription>
                                                此操作將會對 {preview.count} 位玩家發放獎勵，此操作無法復原。
                                            </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                            <AlertDialogCancel>取消</AlertDialogCancel>
                                            <AlertDialogAction onClick={handleDistribute}>確定發放</AlertDialogAction>
                                        </AlertDialogFooter>
                                    </AlertDialogContent>
                                </AlertDialog>
                                </>
                            ) : <p className="text-muted-foreground text-center py-4">沒有符合條件的玩家。</p>}
                        </div>
                    )}
                </CardContent>
            </Card>

        </div>
    );
}

function BattleLogViewer({ battleId, battleName }: { battleId: string, battleName: string }) {
    const [logs, setLogs] = useState<CombatLog[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchLogs = useCallback(async () => {
        setIsLoading(true);
        setError(null);
        const result = await getBattleLogs(battleId);
        if (result.error) {
            setError(result.error);
        } else {
            setLogs(result.logs || []);
        }
        setIsLoading(false);
    }, [battleId]);

    useEffect(() => {
        fetchLogs();
    }, [fetchLogs]);

    return (
        <DialogContent className="max-w-2xl">
            <DialogHeader>
                <DialogTitle>戰鬥紀錄: {battleName}</DialogTitle>
                <DialogDescription>此戰場的所有事件紀錄。</DialogDescription>
            </DialogHeader>
            <ScrollArea className="h-[60vh] mt-4 pr-4">
                {isLoading && <Skeleton className="h-full w-full" />}
                {error && <Alert variant="destructive"><AlertTitle>錯誤</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
                {!isLoading && !error && logs.length === 0 && <p className="text-muted-foreground text-center py-8">沒有紀錄</p>}
                <div className="space-y-2 font-mono text-sm">
                    {logs.map(log => (
                        <p key={log.id}><span className="text-muted-foreground mr-2">[{new Date(log.timestamp).toLocaleString()}]</span>{log.logData}</p>
                    ))}
                </div>
            </ScrollArea>
        </DialogContent>
    )
}

function DamageRewardDialog({ battleId, battleName, allItems, allTitles, onAwarded }: { battleId: string, battleName: string, allItems: Item[], allTitles: Title[], onAwarded: () => void}) {
    const { toast } = useToast();
    const [isOpen, setIsOpen] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [damageStats, setDamageStats] = useState<any[] | null>(null);
    const [mvps, setMvps] = useState<{ yelu?: any, association?: any, wanderer?: any } | null>(null);

    const [thresholdRewards, setThresholdRewards] = useState([
        { damageThreshold: 1000, titleId: '', itemId: '', honorPoints: 0, currency: 0 }
    ]);
    const [topYeluPlayerReward, setTopYeluPlayerReward] = useState({ enabled: false, titleId: '', itemId: '', honorPoints: 0, currency: 0 });
    const [topAssociationPlayerReward, setTopAssociationPlayerReward] = useState({ enabled: false, titleId: '', itemId: '', honorPoints: 0, currency: 0 });
    const [topWandererPlayerReward, setTopWandererPlayerReward] = useState({ enabled: false, titleId: '', itemId: '', honorPoints: 0, currency: 0 });

    const addThresholdTier = () => setThresholdRewards(prev => [...prev, { damageThreshold: 0, titleId: '', itemId: '', honorPoints: 0, currency: 0 }]);
    const removeThresholdTier = (index: number) => setThresholdRewards(prev => prev.filter((_, i) => i !== index));
    const handleThresholdChange = (index: number, field: string, value: any) => {
        setThresholdRewards(prev => prev.map((tier, i) => i === index ? { ...tier, [field]: value } : tier));
    };

    const handlePreviewDamage = async () => {
        setIsProcessing(true);
        setDamageStats(null);
        setMvps(null);
        try {
            const result = await awardBattleDamageRewards({ 
                battleId, 
                isPreview: true, 
                thresholdRewards: [], 
                topYeluPlayerReward: { enabled: false }, 
                topAssociationPlayerReward: { enabled: false },
                topWandererPlayerReward: { enabled: false },
            });
            if (result.error) throw new Error(result.error);
            
            const stats = result.damageStats || [];
            setDamageStats(stats);
            
            if (stats.length === 0) {
                 toast({ variant: 'default', title: '無傷害紀錄', description: '此戰場沒有玩家造成傷害的紀錄。' });
            } else {
                // Calculate MVPs
                const yeluPlayers = stats.filter(p => p.factionId === 'yelu');
                const associationPlayers = stats.filter(p => p.factionId === 'association');
                const wandererPlayers = stats.filter(p => p.factionId === 'wanderer');

                setMvps({
                    yelu: yeluPlayers.length > 0 ? yeluPlayers[0] : null,
                    association: associationPlayers.length > 0 ? associationPlayers[0] : null,
                    wanderer: wandererPlayers.length > 0 ? wandererPlayers[0] : null,
                });
            }
        } catch (error: any) {
            toast({ variant: 'destructive', title: '預覽失敗', description: error.message });
        } finally {
            setIsProcessing(false);
        }
    }

    const handleAward = async () => {
        setIsProcessing(true);
        try {
            const result = await awardBattleDamageRewards({
                battleId,
                thresholdRewards: thresholdRewards.filter(t => t.damageThreshold > 0),
                topYeluPlayerReward,
                topAssociationPlayerReward,
                topWandererPlayerReward
            });
            if (result.error) throw new Error(result.error);
            toast({ title: '操作成功', description: result.message, duration: 8000 });
            onAwarded();
            setIsOpen(false);
        } catch (error: any) {
            toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsProcessing(false);
        }
    };
    
    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
                <Button variant="outline" size="sm"><Award className="h-4 w-4 mr-2"/>結算傷害獎勵</Button>
            </DialogTrigger>
            <DialogContent className="max-w-3xl">
                <DialogHeader>
                    <DialogTitle>結算戰役傷害獎勵: {battleName}</DialogTitle>
                    <DialogDescription>為在此戰役中表現出色的玩家授予獎勵。</DialogDescription>
                </DialogHeader>
                <div className="space-y-6 py-4 max-h-[70vh] overflow-y-auto pr-4">
                    {/* Damage Stats Preview */}
                    <div className="space-y-2">
                        <Button variant="secondary" onClick={handlePreviewDamage} disabled={isProcessing} className="w-full">
                           <BarChart className="h-4 w-4 mr-2"/> {isProcessing && damageStats === null ? '讀取中...' : '預覽傷害統計'}
                        </Button>

                        {mvps && (
                            <div className="border rounded-lg p-4">
                                <h4 className="font-semibold mb-2 text-center">陣營 MVP 預覽</h4>
                                <div className="grid grid-cols-3 gap-2 text-center">
                                    {[
                                        { factionId: 'yelu', label: '夜鷺', mvp: mvps.yelu },
                                        { factionId: 'association', label: '協會', mvp: mvps.association },
                                        { factionId: 'wanderer', label: '流浪者', mvp: mvps.wanderer },
                                    ].map(({ factionId, label, mvp }) => {
                                        const factionInfo = FACTIONS[factionId as keyof typeof FACTIONS];
                                        return (
                                            <div key={factionId} className="flex flex-col items-center p-2 rounded-md border">
                                                <h5 className="font-semibold text-sm" style={{color: factionInfo?.color}}>{label} MVP</h5>
                                                {mvp ? (
                                                    <>
                                                        <p className="font-mono text-base truncate" title={mvp.roleName}>{mvp.roleName}</p>
                                                        <p className="text-xs text-muted-foreground">{mvp.totalDamage.toLocaleString()} 傷害</p>
                                                    </>
                                                ) : <p className="text-xs text-muted-foreground mt-2">無</p>}
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>
                        )}

                        {damageStats && damageStats.length > 0 && (
                            <div className="border rounded-md max-h-48 overflow-y-auto">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>玩家</TableHead>
                                            <TableHead>陣營</TableHead>
                                            <TableHead className="text-right">總傷害</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {damageStats.map(stat => (
                                            <TableRow key={stat.userId}>
                                                <TableCell>{stat.roleName}</TableCell>
                                                <TableCell>
                                                    <Badge style={{ backgroundColor: FACTIONS[stat.factionId as keyof typeof FACTIONS]?.color, color: 'white' }}>
                                                        {FACTIONS[stat.factionId as keyof typeof FACTIONS]?.name || stat.factionId}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell className="text-right font-mono">{stat.totalDamage}</TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                    </div>
                    <Separator/>

                    {/* Threshold Reward */}
                    <div className="p-4 border rounded-lg space-y-4">
                         <div className="flex items-center justify-between">
                            <Label className="text-base font-semibold flex items-center gap-2">
                                <Trophy className="h-5 w-5"/> 傷害達標獎勵
                            </Label>
                            <Button size="sm" variant="outline" onClick={addThresholdTier}><Plus className="h-4 w-4 mr-2"/>新增一層</Button>
                        </div>
                        {thresholdRewards.map((tier, index) => (
                            <div key={index} className="p-3 border rounded-md bg-background/50 space-y-3 relative">
                                <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-7 w-7 text-muted-foreground" onClick={() => removeThresholdTier(index)}><X className="h-4 w-4"/></Button>
                                <div className="space-y-2">
                                    <Label>傷害閾值</Label>
                                    <Input type="number" value={tier.damageThreshold} onChange={e => handleThresholdChange(index, 'damageThreshold', parseInt(e.target.value) || 0)} />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <div className="space-y-2"><Label>榮譽點</Label><Input type="number" value={tier.honorPoints} onChange={e => handleThresholdChange(index, 'honorPoints', parseInt(e.target.value) || 0)} /></div>
                                    <div className="space-y-2"><Label>貨幣</Label><Input type="number" value={tier.currency} onChange={e => handleThresholdChange(index, 'currency', parseInt(e.target.value) || 0)} /></div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                     <div className="space-y-2"><Label>獎勵道具</Label><Select value={tier.itemId || 'none'} onValueChange={(v) => handleThresholdChange(index, 'itemId', v === 'none' ? '' : v)}><SelectTrigger><SelectValue placeholder="無"/></SelectTrigger><SelectContent><SelectItem value="none">無</SelectItem>{allItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent></Select></div>
                                     <div className="space-y-2"><Label>獎勵稱號</Label><Select value={tier.titleId || 'none'} onValueChange={(v) => handleThresholdChange(index, 'titleId', v === 'none' ? '' : v)}><SelectTrigger><SelectValue placeholder="無"/></SelectTrigger><SelectContent><SelectItem value="none">無</SelectItem>{allTitles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select></div>
                                </div>
                            </div>
                        ))}
                    </div>

                     <Separator />
                    {/* Top Player Rewards */}
                    {[
                        { id: 'yelu', label: '夜鷺', state: topYeluPlayerReward, setter: setTopYeluPlayerReward },
                        { id: 'association', label: '協會', state: topAssociationPlayerReward, setter: setTopAssociationPlayerReward },
                        { id: 'wanderer', label: '流浪者', state: topWandererPlayerReward, setter: setTopWandererPlayerReward },
                    ].map(({ id, label, state, setter }) => {
                        const factionInfo = FACTIONS[id as keyof typeof FACTIONS];
                        return (
                            <div key={id} className="p-4 border rounded-lg space-y-4">
                                <div className="flex items-center justify-between">
                                    <Label htmlFor={`${id}-mvp-enabled`} className="text-base font-semibold flex items-center gap-2" style={{color: factionInfo?.color}}>
                                        <Award className="h-5 w-5"/> {label} 傷害冠軍獎 (MVP)
                                    </Label>
                                    <Switch id={`${id}-mvp-enabled`} checked={state.enabled} onCheckedChange={(c) => setter(s => ({...s, enabled: c}))} />
                                </div>
                                <div className={cn("grid grid-cols-2 gap-4", !state.enabled && "opacity-50 pointer-events-none")}>
                                     <div className="space-y-2">
                                        <Label>榮譽點</Label>
                                        <Input type="number" value={state.honorPoints} onChange={e => setter(s => ({...s, honorPoints: parseInt(e.target.value) || 0}))} />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>貨幣</Label>
                                        <Input type="number" value={state.currency} onChange={e => setter(s => ({...s, currency: parseInt(e.target.value) || 0}))} />
                                    </div>
                                    <div className="space-y-2">
                                        <Label>獎勵道具</Label>
                                         <Select value={state.itemId || 'none'} onValueChange={(v) => setter(s => ({...s, itemId: v === 'none' ? undefined : v}))}>
                                            <SelectTrigger><SelectValue placeholder="無"/></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="none">無</SelectItem>
                                                {allItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-2">
                                        <Label>獎勵稱號</Label>
                                         <Select value={state.titleId || 'none'} onValueChange={(v) => setter(s => ({...s, titleId: v === 'none' ? undefined : v}))}>
                                            <SelectTrigger><SelectValue placeholder="無"/></SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="none">無</SelectItem>
                                                {allTitles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>
                            </div>
                        )
                    })}
                </div>
                <DialogFooter>
                    <DialogClose asChild><Button variant="ghost">取消</Button></DialogClose>
                    <Button onClick={handleAward} disabled={isProcessing}>{isProcessing && damageStats !== null ? '結算中...' : '確認發放'}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function BattleManagement({ allItems, allTitles }: { allItems: Item[], allTitles: Title[] }) {
    const { toast } = useToast();
    const storage = useStorage();
    const [battleName, setBattleName] = useState('');
    const [yeluMonsters, setYeluMonsters] = useState<Partial<Monster>[]>([]);
    const [associationMonsters, setAssociationMonsters] = useState<Partial<Monster>[]>([]);
    const [commonMonsters, setCommonMonsters] = useState<Partial<Monster>[]>([]);
    const [rewards, setRewards] = useState<EndOfBattleRewards>({ honorPoints: 0, currency: 0, logMessage: '' });
    const [isActionLoading, setIsActionLoading] = useState(false);
    const [allCombatEncounters, setAllCombatEncounters] = useState<CombatEncounter[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [lastEncounterId, setLastEncounterId] = useState<string | null>(null);

    const fetchEncounters = useCallback(async (loadMore = false) => {
        if (!loadMore) {
            setIsLoading(true);
            setAllCombatEncounters([]);
            setLastEncounterId(null);
        } else {
            setIsLoadingMore(true);
        }
        try {
            const result = await getCombatEncountersPaginated({ lastVisibleId: loadMore ? lastEncounterId : null });
            if (result.error) throw new Error(result.error);
            setAllCombatEncounters(prev => loadMore ? [...prev, ...result.encounters] : result.encounters);
            setLastEncounterId(result.lastDocId);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '讀取共鬥歷史失敗', description: e.message });
        } finally {
            setIsLoading(false);
            setIsLoadingMore(false);
        }
    }, [lastEncounterId, toast]);

    useEffect(() => {
        fetchEncounters();
    }, [fetchEncounters]);
    
    const [newMonster, setNewMonster] = useState<Partial<Omit<Monster, 'monsterId' | 'originalHp'>> & { quantity: number }>({ name: '', factionId: 'yelu', hp: 1000, atk: '10+1d6', imageUrl: '', quantity: 1 });
    const [newMonsterImageFile, setNewMonsterImageFile] = useState<File | null>(null);
    const [newMonsterImageSource, setNewMonsterImageSource] = useState<'url' | 'upload'>('url');
    const [isAddingMonster, setIsAddingMonster] = useState(false);
    
    const [isArchiving, setIsArchiving] = useState(false);
    
    const currentBattle = useMemo(() => allCombatEncounters?.[0] && allCombatEncounters[0].status !== 'closed' ? allCombatEncounters[0] : null, [allCombatEncounters]);

    const addMonster = (faction: 'yelu' | 'association' | 'common') => {
        const monsterTemplate: Partial<Monster> = { name: '', imageUrl: '', hp: 1000, atk: '10+1d6', factionId: faction };
        if (faction === 'yelu') setYeluMonsters([...yeluMonsters, monsterTemplate]);
        else if (faction === 'association') setAssociationMonsters([...associationMonsters, monsterTemplate]);
        else setCommonMonsters([...commonMonsters, monsterTemplate]);
    };

    const updateMonsterList = (setter: React.Dispatch<React.SetStateAction<Partial<Monster>[]>>, index: number, field: keyof Monster, value: any) => {
        setter(prev => {
            const updated = [...prev];
            updated[index] = { ...updated[index], [field]: value };
            return updated;
        });
    };
    
    const removeMonsterFromList = (setter: React.Dispatch<React.SetStateAction<Partial<Monster>[]>>, index: number) => {
       setter(prev => prev.filter((_, i) => i !== index));
    }

    const handleCreateBattle = async () => {
        if (!battleName) {
            toast({ variant: 'destructive', title: '錯誤', description: '請為戰場命名。' });
            return;
        }
        const allMonsters = [...yeluMonsters, ...associationMonsters, ...commonMonsters];
        if (allMonsters.length === 0) {
            toast({ variant: 'destructive', title: '錯誤', description: '請至少新增一隻災獸。' });
            return;
        }
        
        setIsActionLoading(true);
        try {
            
            const result = await createBattle({ name: battleName, monsters: allMonsters as Omit<Monster, 'monsterId' | 'originalHp'>[], rewards });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `戰場「${battleName}」已開啟！準備時間 30 分鐘。` });

            setBattleName('');
            setYeluMonsters([]);
            setAssociationMonsters([]);
            setCommonMonsters([]);
            setRewards({ honorPoints: 0, currency: 0, logMessage: '' });
            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '開啟失敗', description: error.message });
        } finally {
            setIsActionLoading(false);
        }
    };
    
    const handleStartBattle = async () => {
        if (!currentBattle) return;
        setIsActionLoading(true);
        try {
            const result = await startBattle(currentBattle.id);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '戰場已正式開始！' });
            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsActionLoading(false);
        }
    }

    const handleEndBattle = async () => {
        if (!currentBattle) return;
        setIsActionLoading(true);
        try {
            const result = await endBattle(currentBattle.id);
            if (result.error) throw new Error(result.error);
            toast({ title: '操作成功', description: result.message, duration: 8000 });
            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsActionLoading(false);
        }
    }
    
    const handleAddMonster = async () => {
        if (!currentBattle || !newMonster.name) {
             toast({ variant: 'destructive', title: '錯誤', description: '請填寫災獸名稱。' });
            return;
        }
        setIsAddingMonster(true);

        let finalImageUrl = newMonster.imageUrl || '';
         if (newMonsterImageSource === 'upload' && newMonsterImageFile) {
            try {
                const filePath = `monsters/${currentBattle.id}/${newMonsterImageFile.name}`;
                const fileRef = ref(storage, filePath);
                await uploadBytes(fileRef, newMonsterImageFile);
                finalImageUrl = await getDownloadURL(fileRef);
            } catch (error: any) {
                toast({ variant: 'destructive', title: '圖片上傳失敗', description: error.message });
                setIsAddingMonster(false);
                return;
            }
        }
        
        try {
            const monstersToAdd: Omit<Monster, 'originalHp' | 'monsterId'>[] = [];
            const quantity = newMonster.quantity || 1;
            for (let i = 0; i < quantity; i++) {
                monstersToAdd.push({
                    name: `${newMonster.name}${quantity > 1 ? ` #${i + 1}` : ''}`,
                    factionId: newMonster.factionId!,
                    hp: newMonster.hp!,
                    atk: newMonster.atk!,
                    imageUrl: finalImageUrl,
                });
            }

            const result = await addMonstersToBattle(currentBattle.id, monstersToAdd);
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `已將 ${quantity} 隻「${newMonster.name}」增援至戰場！` });
            
            setNewMonster(prev => ({...prev, name: ''}));
            setNewMonsterImageFile(null);

            await fetchEncounters();
        } catch (error: any) {
             toast({ variant: 'destructive', title: '增援失敗', description: error.message });
        } finally {
            setIsAddingMonster(false);
        }
    };

    const handleManualArchive = async (battleId: string) => {
        setIsArchiving(true);
        try {
            const result = await archiveAndProcessBattleLogs(battleId);
            if (result.error) throw new Error(result.error);
            toast({ title: '操作成功', description: result.message || `戰役 ${battleId} 的日誌已成功封存與結算。`, duration: 8000 });
        } catch (error: any) {
            toast({ variant: 'destructive', title: '手動封存失败', description: error.message });
        } finally {
            setIsArchiving(false);
        }
    };


    const renderMonsterForm = (faction: 'yelu' | 'association' | 'common', monsters: Partial<Monster>[], setter: React.Dispatch<React.SetStateAction<Partial<Monster>[]>>) => {
        const factionInfo = faction === 'common' ? { name: '通用', color: 'hsl(var(--primary))' } : FACTIONS[faction];
        return (
            <Card style={{borderColor: factionInfo.color}}>
                <CardHeader className="flex-row items-center justify-between">
                    <CardTitle style={{color: factionInfo.color}}>{factionInfo.name} 災獸</CardTitle>
                    <Button variant="outline" size="sm" onClick={() => addMonster(faction)}><Plus className="h-4 w-4 mr-2" />新增</Button>
                </CardHeader>
                <CardContent className="space-y-4">
                    {monsters.map((monster, index) => (
                        <div key={index} className="p-4 border rounded-md space-y-3 relative bg-card/50">
                            <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-7 w-7 text-muted-foreground" onClick={() => removeMonsterFromList(setter, index)}><X className="h-4 w-4"/></Button>
                            <div className="space-y-1">
                                <Label>災獸名稱</Label>
                                <Input value={monster.name} onChange={(e) => updateMonsterList(setter, index, 'name', e.target.value)} />
                            </div>
                             <div className="space-y-1">
                                <Label>圖片網址</Label>
                                <Input value={monster.imageUrl} onChange={(e) => updateMonsterList(setter, index, 'imageUrl', e.target.value)} />
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1">
                                    <Label>HP</Label>
                                    <Input type="number" value={monster.hp} onChange={(e) => updateMonsterList(setter, index, 'hp', parseInt(e.target.value))} />
                                </div>
                                <div className="space-y-1">
                                    <Label>ATK (格式: 20+1d10)</Label>
                                    <Input value={monster.atk} onChange={(e) => updateMonsterList(setter, index, 'atk', e.target.value)} />
                                </div>
                            </div>
                        </div>
                    ))}
                    {monsters.length === 0 && <p className="text-sm text-muted-foreground text-center py-4">此分類尚無災獸</p>}
                </CardContent>
            </Card>
        )
    }

    return (
        <div>
            <h3 className="text-lg font-semibold">共鬥管理</h3>
            <p className="text-muted-foreground mt-2">
                開啟新的共鬥戰場，設定災獸屬性，並查看過去的戰鬥紀錄。
            </p>
            {isLoading ? <Skeleton className="h-48 w-full mt-4" /> : currentBattle && currentBattle.status !== 'ended' && (
              <Card className="mt-4 border-primary">
                  <CardHeader>
                      <CardTitle>當前戰場：{currentBattle.name}</CardTitle>
                      <CardDescription>
                          狀態：<Badge variant={currentBattle.status === 'active' ? 'destructive' : 'secondary'}>{currentBattle.status}</Badge>
                      </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-4">
                        <div>
                             <h4 className="font-semibold mb-2">災獸資訊</h4>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {currentBattle.monsters.map((monster, i) => (
                                    <div key={monster.monsterId} className="flex justify-between items-center text-sm p-2 border rounded-md">
                                        <span>{monster.name} ({monster.factionId})</span>
                                        <span className="font-mono text-muted-foreground">HP: {monster.hp} / ATK: {monster.atk}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                         <Dialog>
                            <DialogTrigger asChild>
                                <Button variant="outline"><Plus className="h-4 w-4 mr-2"/>增援災獸</Button>
                            </DialogTrigger>
                            <DialogContent>
                                <DialogHeader><DialogTitle>新增災獸至目前戰場</DialogTitle></DialogHeader>
                                <div className="space-y-4 py-4">
                                    <div className="space-y-2"><Label>災獸名稱</Label><Input value={newMonster.name} onChange={e => setNewMonster({...newMonster, name: e.target.value})}/></div>
                                     <div className="space-y-2"><Label>數量</Label><Input type="number" value={newMonster.quantity} onChange={e => setNewMonster({...newMonster, quantity: parseInt(e.target.value) || 1})}/></div>
                                    <div className="space-y-2">
                                        <Label>圖片</Label>
                                        <Tabs value={newMonsterImageSource} onValueChange={v => setNewMonsterImageSource(v as any)} className="w-full">
                                          <TabsList className="grid w-full grid-cols-2">
                                            <TabsTrigger value="url">網址</TabsTrigger>
                                            <TabsTrigger value="upload">上傳</TabsTrigger>
                                          </TabsList>
                                          <TabsContent value="url" className="mt-2">
                                            <Input value={newMonster.imageUrl} onChange={e => setNewMonster({...newMonster, imageUrl: e.target.value})}/>
                                          </TabsContent>
                                          <TabsContent value="upload" className="mt-2">
                                            <Input type="file" accept="image/*" onChange={e => setNewMonsterImageFile(e.target.files?.[0] || null)} />
                                          </TabsContent>
                                        </Tabs>
                                    </div>
                                    <div className="space-y-2"><Label>HP</Label><Input type="number" value={newMonster.hp} onChange={e => setNewMonster({...newMonster, hp: parseInt(e.target.value)})}/></div>
                                    <div className="space-y-2"><Label>ATK (格式: 20+1d10)</Label><Input value={newMonster.atk} onChange={e => setNewMonster({...newMonster, atk: e.target.value})}/></div>
                                    <div className="space-y-2"><Label>所屬陣營</Label>
                                     <Select value={newMonster.factionId} onValueChange={(v) => setNewMonster({ ...newMonster, factionId: v as any })}>
                                        <SelectTrigger><SelectValue/></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="yelu">夜鷺</SelectItem>
                                            <SelectItem value="association">協會</SelectItem>
                                            <SelectItem value="common">通用</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    </div>
                                </div>
                                <DialogFooter>
                                    <DialogClose asChild><Button variant="ghost">取消</Button></DialogClose>
                                    <Button onClick={handleAddMonster} disabled={isAddingMonster}>{isAddingMonster ? '新增中...' : '確認新增'}</Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                    </div>
                  </CardContent>
                  <CardFooter className="gap-2">
                        {currentBattle.status === 'preparing' && (
                            <Button onClick={handleStartBattle} disabled={isActionLoading} variant="destructive">手動開始戰鬥</Button>
                        )}
                         <AlertDialog>
                            <AlertDialogTrigger asChild>
                                <Button variant="destructive" disabled={isActionLoading}>結束戰場並發放獎勵</Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                <AlertDialogTitle>確認結束戰場？</AlertDialogTitle>
                                <AlertDialogDescription>此操作將會結束當前戰場，封存日誌並發放獎勵。此動作無法復原。</AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                <AlertDialogCancel>取消</AlertDialogCancel>
                                <AlertDialogAction onClick={handleEndBattle}>確認結束</AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                  </CardFooter>
              </Card>
            )}
            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>開啟新戰場</CardTitle>
                </CardHeader>
                <CardContent className="space-y-6">
                    <div className="space-y-2">
                        <Label htmlFor="battle-name">戰場名稱</Label>
                        <Input id="battle-name" value={battleName} onChange={(e) => setBattleName(e.target.value)} placeholder="例如：月度BOSS戰、緊急討伐任務"/>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                        {renderMonsterForm('yelu', yeluMonsters, setYeluMonsters)}
                        {renderMonsterForm('association', associationMonsters, setAssociationMonsters)}
                        {renderMonsterForm('common', commonMonsters, setCommonMonsters)}
                    </div>
                    <div>
                        <Label className="text-base font-semibold">結束戰場獎勵</Label>
                        <div className="p-4 mt-2 border rounded-lg space-y-4">
                           <div className="space-y-2">
                             <Label>活動日誌訊息</Label>
                             <Input placeholder="例如：成功討伐ＯＯＯ獎勵" value={rewards.logMessage} onChange={e => setRewards(r => ({ ...r, logMessage: e.target.value }))} />
                           </div>
                           <div className="grid grid-cols-2 gap-4">
                               <div className="space-y-2">
                                <Label>榮譽點</Label>
                                <Input type="number" value={rewards.honorPoints} onChange={e => setRewards(r => ({ ...r, honorPoints: parseInt(e.target.value) || 0}))} />
                               </div>
                               <div className="space-y-2">
                                <Label>貨幣</Label>
                                <Input type="number" value={rewards.currency} onChange={e => setRewards(r => ({ ...r, currency: parseInt(e.target.value) || 0}))} />
                               </div>
                           </div>
                             <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-2">
                                    <Label>獎勵道具 (選填)</Label>
                                    <Select onValueChange={v => setRewards(r => ({...r, itemId: v === 'none' ? undefined : v}))}>
                                        <SelectTrigger><SelectValue placeholder="選擇道具"/></SelectTrigger>
                                        <SelectContent><SelectItem value="none">無</SelectItem>{allItems?.map(i => <SelectItem value={i.id} key={i.id}>{i.name}</SelectItem>)}</SelectContent>
                                    </Select>
                                </div>
                                 <div className="space-y-2">
                                    <Label>獎勵称號 (選填)</Label>
                                     <Select onValueChange={v => setRewards(r => ({...r, titleId: v === 'none' ? undefined : v}))}>
                                        <SelectTrigger><SelectValue placeholder="選擇稱號"/></SelectTrigger>
                                        <SelectContent><SelectItem value="none">無</SelectItem>{allTitles?.map(t => <SelectItem value={t.id} key={t.id}>{t.name}</SelectItem>)}</SelectContent>
                                    </Select>
                                </div>
                           </div>
                        </div>
                    </div>
                </CardContent>
                <CardFooter>
                    <Button onClick={handleCreateBattle} disabled={isActionLoading || (!!currentBattle && currentBattle.status !== 'ended')} className="w-full">
                        {isActionLoading ? "開啟中..." : (!!currentBattle && currentBattle.status !== 'ended') ? '有戰場正在進行中' : "確認并開啟戰場"}
                    </Button>
                </CardFooter>
            </Card>

            <div className="mt-8">
                 <h3 className="text-lg font-semibold flex items-center gap-2 mb-4"><History /> 歷史戰場紀錄</h3>
                 <div className="border rounded-md">
                     <Table>
                        <TableHeader><TableRow><TableHead>名稱</TableHead><TableHead>狀態</TableHead><TableHead>開始時間</TableHead><TableHead>結束時間</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                        <TableBody>
                            {isLoading ? <TableRow><TableCell colSpan={5}><Skeleton className="w-full h-10"/></TableCell></TableRow>
                            : allCombatEncounters && allCombatEncounters.length > 0 ? allCombatEncounters.map(b => (
                                <TableRow key={b.id}>
                                    <TableCell>{b.name}</TableCell>
                                    <TableCell><Badge variant={b.status === 'ended' ? 'outline' : 'default'}>{b.status}</Badge></TableCell>
                                    <TableCell>{b.startTime ? new Date(b.startTime).toLocaleString() : '-'}</TableCell>
                                    <TableCell>{b.endTime ? new Date(b.endTime).toLocaleString() : '-'}</TableCell>
                                    <TableCell className="space-x-2">
                                        <Dialog>
                                            <DialogTrigger asChild>
                                                <Button variant="ghost" size="sm">查看 Log</Button>
                                            </DialogTrigger>
                                            <BattleLogViewer battleId={b.id} battleName={b.name}/>
                                        </Dialog>
                                         {b.status === 'ended' && (
                                            <DamageRewardDialog battleId={b.id} battleName={b.name} allItems={allItems} allTitles={allTitles} onAwarded={fetchEncounters} />
                                        )}
                                        <Button variant="outline" size="sm" onClick={() => handleManualArchive(b.id)} disabled={isArchiving}>
                                          <Archive className="h-4 w-4 mr-2" />
                                          {isArchiving ? '處理中' : '手動封存/結算'}
                                        </Button>
                                    </TableCell>
                                </TableRow>
                            )) : <TableRow><TableCell colSpan={5} className="h-24 text-center">沒有任何歷史戰場紀錄</TableCell></TableRow>}
                        </TableBody>
                     </Table>
                 </div>
                 {lastEncounterId && (
                    <div className="flex justify-center mt-4">
                        <Button onClick={() => fetchEncounters(true)} disabled={isLoadingMore}>
                            {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}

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
      setItems(data.items || []);
      setTitles(data.titles || []);
      setTaskTypes(data.taskTypes || []);
      setCraftRecipes(data.craftRecipes || []);
      setSkills(data.skills || []);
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
            <TabsList className="flex flex-wrap h-auto sm:grid sm:h-auto sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-10">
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
              <TabsContent value="store">
                 <StoreManagement
                    items={items}
                    titles={titles}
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
                    users={users}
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
