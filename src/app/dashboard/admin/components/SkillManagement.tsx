
'use client';

import { useState, useMemo } from 'react';
import { useToast } from '@/hooks/use-toast';
import { updateSkill } from '@/app/actions/update-skill';
import type { Skill, CombatEffect, CombatEffectType } from '@/lib/types';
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
import { Edit, Plus, X, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';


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

function formatSkillEffects(effects: CombatEffect[]): string {
    if (!effects || effects.length === 0) return '無';
    return effects.map(e => {
        const typeLabel = combatEffectOptions.find(t => t.value === e.effectType)?.label || e.effectType;
        if (e.effectType === 'CHANCE_DMG') {
            return `${e.probability}%機率造成 ${e.value} 傷害`;
        }
        if (e.duration) {
            return `${typeLabel}: ${e.value}, 持續 ${e.duration} 回合`;
        }
        return `${typeLabel}: ${e.value}`;
    }).join('; ');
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

    const handleEffectChange = (index: number, field: keyof CombatEffect, value: any) => {
        const newEffects = [...(editedSkill.effects || [])];
        const effect = { ...newEffects[index] };
        
        (effect as any)[field] = value;

        if (field === 'effectType') {
            delete effect.probability;
            delete effect.duration;
            if (value === 'CHANCE_DMG') effect.probability = 100;
        }

        newEffects[index] = effect;
        setEditedSkill({ ...editedSkill, effects: newEffects });
    };

    const addEffect = () => {
        const newEffect: CombatEffect = { effectType: 'HEAL', value: 0 };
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
                    {(editedSkill.effects || []).map((effect, index) => {
                        const isBuffDebuff = ['ATK_BUFF', 'ATK_DEBUFF', 'DEF_BUFF', 'DEF_DEBUFF'].includes(effect.effectType);
                        return (
                            <div key={index} className="p-3 border rounded-md bg-background/50 space-y-3 relative">
                                <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-6 w-6" onClick={() => removeEffect(index)}><X className="h-4 w-4" /></Button>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <Select value={effect.effectType} onValueChange={(v) => handleEffectChange(index, 'effectType', v)}>
                                        <SelectTrigger><SelectValue placeholder="效果類型" /></SelectTrigger>
                                        <SelectContent>
                                            {combatEffectOptions.map(type => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                    {effect.effectType === 'CHANCE_DMG' && (
                                        <Input type="number" placeholder="機率 (0-100)%" value={effect.probability || ''} onChange={e => handleEffectChange(index, 'probability', parseInt(e.target.value))} />
                                    )}
                                </div>
                                <div className="space-y-1">
                                    <Input 
                                        placeholder="數值" 
                                        type="number"
                                        value={isBuffDebuff ? (((effect.value as number) || 0) * 100) : (effect.value || 0)} 
                                        onChange={e => {
                                            const rawValue = parseFloat(e.target.value) || 0;
                                            const finalValue = isBuffDebuff ? rawValue / 100 : rawValue;
                                            handleEffectChange(index, 'value', finalValue)
                                        }}
                                    />
                                    <p className="text-xs px-1 text-muted-foreground">{getValueHelperText(effect.effectType)}</p>
                                </div>
                                {['ATK_BUFF', 'ATK_DEBUFF', 'DEF_BUFF', 'DEF_DEBUFF'].includes(effect.effectType) && (
                                    <Input type="number" placeholder="持續回合數 (選填)" value={effect.duration || ''} onChange={e => handleEffectChange(index, 'duration', parseInt(e.target.value))} />
                                )}
                            </div>
                        )
                    })}
                </div>
                 <div className="md:col-span-2 flex items-center space-x-2 pt-4">
                    <Checkbox 
                        id="skill-hidden" 
                        checked={editedSkill.isHidden} 
                        onCheckedChange={checked => setEditedSkill({...editedSkill, isHidden: !!checked})}
                    />
                    <Label htmlFor="skill-hidden">隱藏此技能 (玩家將無法在戰鬥中看到或使用)</Label>
                </div>
            </CardContent>
            <CardFooter className="flex justify-end gap-2">
                <Button variant="ghost" onClick={onCancel}>取消</Button>
                <Button onClick={handleSave} disabled={isSaving}>{isSaving ? "儲存中..." : "儲存"}</Button>
            </CardFooter>
        </Card>
    );
}


export default function SkillManagement({
  skills,
  onSkillUpdated,
  isLoading,
}: {
  skills: Skill[];
  onSkillUpdated: () => void;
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
            onSkillUpdated();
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
                    <TableHeader><TableRow><TableHead>名稱</TableHead><TableHead>效果</TableHead><TableHead>冷卻</TableHead><TableHead>狀態</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                    <TableBody>
                        {isLoading ? (
                            <TableRow><TableCell colSpan={5}><Skeleton className="h-8 w-full"/></TableCell></TableRow>
                        ) : currentSkills.length > 0 ? (
                            currentSkills.map(skill => (
                                <TableRow key={skill.id}>
                                    <TableCell>{skill.name}</TableCell>
                                    <TableCell className="text-xs truncate max-w-xs">{formatSkillEffects(skill.effects)}</TableCell>
                                    <TableCell>{skill.cooldown}</TableCell>
                                    <TableCell>
                                        <Badge variant={skill.isHidden ? 'outline' : 'secondary'}>{skill.isHidden ? '隱藏' : '公開'}</Badge>
                                    </TableCell>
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
                            <TableRow><TableCell colSpan={5} className="h-24 text-center">此分類尚無技能</TableCell></TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
        </div>
    );
}
