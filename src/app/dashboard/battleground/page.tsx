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
import { Progress } from '@/components/ui/progress';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Heart, Shield, Sword, CheckCircle2, WandSparkles, EyeOff, Sparkles, Edit, Check, X, ImageOff, History, Loader2 } from 'lucide-react';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useUser, useFirestore, useMemoFirebase, useDatabase, errorEmitter, FirestorePermissionError } from '@/firebase';
import { doc, collection, query as firestoreQuery, orderBy, limit, getDocs, updateDoc, deleteField, getDoc } from 'firebase/firestore';
import { ref, onValue, off, query, limitToLast, orderByChild, onChildAdded, onChildChanged, DataSnapshot, get, startAfter } from 'firebase/database';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { CombatEncounter, User, Item, Skill, Monster, CombatLog, AttributeEffect, CombatEffect, RtdbParticipant, ActiveBuff } from '@/lib/types';
import { Skeleton } from '@/components/ui/skeleton';
import { TooltipProvider, Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { performAttack } from '@/app/actions/perform-attack';
import { useSkill } from '@/app/actions/use-skill';
import { useBattleItem } from '@/app/actions/use-battle-item';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { getGameData } from '@/app/actions/get-game-data';
import { getServerTime } from '@/app/actions/system-actions';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { equipItem } from '@/app/actions/equip-item';
import { updateSkillCustomName } from '@/app/actions/settings/update-custom-names';
import { Input } from '@/components/ui/input';
import { getPlayerBattleHistory, getPlayerBattleDetail, type PlayerBattleSummary, type PlayerBattleDetail } from '@/app/actions/get-player-battle-history';
import { getBattleLogs } from '@/app/actions/get-battle-logs';

const BATTLE_COOLDOWN_SECONDS = 20;

// --- Helper Functions (保持不變) ---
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
    let desc = '';

    switch(combatEffect.effectType) {
        case 'HEAL': desc += `恢復 ${combatEffect.value} HP`; break;
        case 'COST': desc += `消耗 ${combatEffect.value} HP`; break;
        case 'DIRECT_DMG': desc += `造成 ${combatEffect.value} 點直接傷害`; break;
        case 'CHANCE_DMG': desc = `${combatEffect.probability || 100}%機率造成 ${combatEffect.value} 點傷害`; break;
        case 'ATK_BUFF': desc += `提升攻擊力 ${Number(combatEffect.value) * 100}%`; break;
        case 'DEF_BUFF': desc += `減少受到傷害 ${Number(combatEffect.value) * 100}%`; break;
        case 'ATK_DEBUFF': desc += `降低攻擊力 ${Number(combatEffect.value) * 100}%`; break;
        case 'DEF_DEBUFF': desc += `增加受到傷害 ${Number(combatEffect.value) * 100}%`; break;
        default: return '未知效果';
    }
    if (combatEffect.duration) desc += `，持續 ${combatEffect.duration} 回合`;
    if ('turnsLeft' in effect && (effect as any).turnsLeft > 0) desc += ` (剩餘 ${(effect as any).turnsLeft} 回合)`;
    return desc;
}

// --- Components (微調) ---

const BattleTimer = ({ battle, onRefresh }: { battle: CombatEncounter | null, onRefresh: () => void }) => {
    const [timeLeft, setTimeLeft] = useState('00:00:00');
    const [isExpired, setIsExpired] = useState(false);

    useEffect(() => {
        if (!battle) return;
        
        if (battle.status !== 'preparing' && battle.status !== 'active') {
             if (!['ended', 'closed'].includes(battle.status)) {
                // It's not ended or closed, but also not preparing or active. Treat as active for timer.
             } else {
                return; // Stop if ended or closed
             }
        }

        let targetTime: Date | null = null;
        if (battle.status === 'preparing' && battle.preparationEndTime) {
            targetTime = typeof battle.preparationEndTime.toDate === 'function' 
                ? battle.preparationEndTime.toDate() 
                : new Date(battle.preparationEndTime as any);
        } else if (battle.startTime) { // Fallback for active or undefined status
            const startTime = typeof battle.startTime.toDate === 'function' 
                ? battle.startTime.toDate() 
                : new Date(battle.startTime as any);
            targetTime = new Date(startTime.getTime() + 24 * 60 * 60 * 1000);
        }

        if (!targetTime) {
            setTimeLeft('00:00:00');
            return;
        }

        const interval = setInterval(() => {
            const now = new Date();
            const difference = targetTime!.getTime() - now.getTime();

            if (difference <= 0) {
                clearInterval(interval);
                setTimeLeft('00:00:00');
                if (!isExpired) {
                    setIsExpired(true);
                    onRefresh();
                }
                return;
            }
            
            const hours = Math.floor(difference / (1000 * 60 * 60));
            const minutes = Math.floor((difference / 1000 / 60) % 60);
            const seconds = Math.floor((difference / 1000) % 60);

            setTimeLeft(`${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`);
        }, 1000);

        return () => clearInterval(interval);
    }, [battle, onRefresh, isExpired]);
    
    // 放寬判斷：只要不是已結束或已關閉，都顯示相關狀態
    if (!battle || ['ended', 'closed'].includes(battle.status)) {
        return (
             <Card>
                <CardHeader className="text-center p-4">
                    <CardTitle className="text-sm font-medium text-muted-foreground">戰場狀態</CardTitle>
                    <CardDescription className="text-2xl font-mono font-bold">未開啟</CardDescription>
                </CardHeader>
            </Card>
        )
    }

    const title = battle?.status === 'preparing' ? '準備倒數' : '戰場剩餘時間';

    return (
        <Card>
            <CardHeader className="text-center p-4">
                <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
                <CardDescription className="text-3xl font-mono font-bold">{timeLeft}</CardDescription>
            </CardHeader>
        </Card>
    );
};

const PlayerStatus = ({ userData, rtdbParticipant, fsEquippedItems, allItems }: { userData: User; rtdbParticipant: RtdbParticipant | null; fsEquippedItems: string[] | undefined; allItems: Item[] | null }) => {
    
  const { finalAtk, baseAtk, equipAtk, diceAtkString, atkBuffPercent, finalDef, baseDef, equipDef, diceDefString, defBuffPercent, finalHP, isSnapshot, breakdownAtk, breakdownDef, diceAtkStr, diceDefStr } = useMemo(() => {
        if (!userData || !allItems) {
          return { 
            finalAtk: 0, baseAtk: 0, equipAtk: 0, diceAtkString: '', atkBuffPercent: 0, 
            finalDef: 0, baseDef: 0, equipDef: 0, diceDefString: '', defBuffPercent: 0,
                finalHP: 0, isSnapshot: false, breakdownAtk: '', breakdownDef: '', diceAtkStr: '', diceDefStr: '' 
            };
        }

        // A. 鎖定狀態 (Snapshot Mode) - 讀取 RTDB
        if (rtdbParticipant?.snapshotStats) {
            const snap = rtdbParticipant.snapshotStats;
            
            let atkMultiplier = 1.0;
            let defBuffMultiplier = 1.0;
            (rtdbParticipant.buffs || []).forEach(buff => {
                if (buff.effectType === 'ATK_BUFF') atkMultiplier += Number(buff.value);
                if (buff.effectType === 'ATK_DEBUFF') atkMultiplier -= Number(buff.value);
                if (buff.effectType === 'DEF_BUFF') defBuffMultiplier += Number(buff.value);
                if (buff.effectType === 'DEF_DEBUFF') defBuffMultiplier -= Number(buff.value);
            });

            const finalAtk = Math.round(snap.atk * atkMultiplier);
            const finalDef = Math.round(snap.def * Math.max(0, defBuffMultiplier));
            
            const safeDiceAtk = snap.diceAtk || [];
            const safeDiceDef = snap.diceDef || [];

            return {
                finalAtk,
                finalDef,
                finalHP: snap.maxHp,
                baseAtk: 0, equipAtk: 0, diceAtkString: '', diceDefString: '', // unused in snapshot mode display
                isSnapshot: true,
                
                diceAtkStr: safeDiceAtk.length > 0 ? `+${safeDiceAtk.join('+')}` : '',
                diceDefStr: safeDiceDef.length > 0 ? `+${safeDiceDef.join('+')}` : '',
                breakdownAtk: `(${snap.baseAtk} + ${snap.equipAtk})`,
                breakdownDef: `(${snap.baseDef} + ${snap.equipDef})`,
                
                atkBuffPercent: (atkMultiplier - 1) * 100,
                defBuffPercent: (defBuffMultiplier - 1) * 100
            };
        } 
        // B. 預覽狀態 (Preview Mode) - 讀取 Firestore / User Data
        else {
          let baseAtk = userData.attributes.atk;
          let baseDef = userData.attributes.def;
          let baseHP = userData.attributes.hp;
          let equipHp = 0, equipAtk = 0, equipDef = 0;
          let atkMult = 1.0, defMult = 1.0, hpMult = 1.0;
          let diceAtkParts: string[] = [];
          let diceDefParts: string[] = [];
          
          const equippedItems = fsEquippedItems || userData.equipment || [];
          
          equippedItems.forEach(itemId => {
              const item = allItems.find(i => i.id === itemId);
              if (item) {
                  item.effects?.forEach(effect => {
                    if ('attribute' in effect) {
                      const ae = effect as AttributeEffect;
                      if (ae.attribute === 'atk' && ae.operator === '+') equipAtk += Number(ae.value);
                      if (ae.attribute === 'def' && ae.operator === '+') equipDef += Number(ae.value);
                      if (ae.attribute === 'hp' && ae.operator === '+') equipHp += Number(ae.value);
                      if (ae.attribute === 'atk' && ae.operator === 'd') diceAtkParts.push(String(ae.value));
                      if (ae.attribute === 'def' && ae.operator === 'd') diceDefParts.push(String(ae.value));
                      if (ae.attribute === 'atk' && ae.operator === '*') atkMult += (Number(ae.value) - 1);
                      if (ae.attribute === 'def' && ae.operator === '*') defMult += (Number(ae.value) - 1);
                      if (ae.attribute === 'hp' && ae.operator === '*') hpMult += (Number(ae.value) - 1);
                  }
                  });
              }
          });

          return {
              finalAtk: Math.round((baseAtk + equipAtk) * atkMult),
              finalDef: Math.round((baseDef + equipDef) * defMult),
              finalHP: Math.round((baseHP + equipHp) * hpMult),
                baseAtk, equipAtk, diceAtkString: '', diceDefString: '',
                isSnapshot: false,

                diceAtkStr: diceAtkParts.length > 0 ? `+${diceAtkParts.join('+')}` : '',
                diceDefStr: diceDefParts.length > 0 ? `+${diceDefParts.join('+')}` : '',
                breakdownAtk: `(${baseAtk} + ${equipAtk})`,
                breakdownDef: `(${baseDef} + ${equipDef})`,
                
                atkBuffPercent: 0,
                defBuffPercent: 0
            };
        }
    }, [userData, rtdbParticipant, allItems, fsEquippedItems]);
    
    if (!userData) return <Skeleton className="h-48 w-full" />;

    const maxHP = finalHP;
    const currentHP = rtdbParticipant?.currentHp ?? maxHP;

    return (
        <Card>
            <CardHeader>
                <CardTitle>玩家狀態</CardTitle>
                <CardDescription>您目前的戰鬥數值</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {(rtdbParticipant?.buffs || []).length > 0 && (
                    <div className="space-y-2">
                        <h4 className="text-sm font-semibold flex items-center gap-2"><Sparkles className="h-4 w-4 text-yellow-400" />目前效果</h4>
                        <div className="flex flex-wrap gap-2">
                            {rtdbParticipant?.buffs.map((buff, i) => (
                                <TooltipProvider key={i}><Tooltip><TooltipTrigger asChild>
                                    <Badge variant="outline">{formatEffect(buff)}</Badge>
                                </TooltipTrigger><TooltipContent><p>{formatEffect(buff)}</p></TooltipContent></Tooltip></TooltipProvider>
                            ))}
                        </div>
                    </div>
                )}
                <div className="space-y-1">
                    <div className="flex justify-between items-center text-sm">
                        <span className="font-medium text-green-400">HP</span>
                        <span className="font-mono">{currentHP} / {maxHP}</span>
                    </div>
                    <Progress value={(currentHP / (maxHP || 1)) * 100} className="h-3 bg-green-500/20 [&>div]:bg-green-500" />
                </div>
                <div className="grid grid-cols-1 gap-4">
                    {/* 攻擊力區塊 */}
                    <div className="flex flex-col gap-1 border p-2 rounded-md">
                        <div className="flex items-center gap-2 text-muted-foreground"><Sword className="h-4 w-4" /> 攻擊力</div>
                        <div className="font-mono text-lg font-bold flex flex-wrap items-baseline gap-2">
                            <span>{finalAtk}{diceAtkStr}</span>
                            <span className="text-sm font-normal text-muted-foreground">{breakdownAtk}</span>
                            {atkBuffPercent !== 0 && (
                                <span className={cn("text-xs font-normal", atkBuffPercent > 0 ? "text-green-400" : "text-red-400")}>
                                    {atkBuffPercent > 0 ? `+${atkBuffPercent.toFixed(0)}%` : `${atkBuffPercent.toFixed(0)}%`}
                                </span>
                            )}
                        </div>
                    </div>
                    {/* 防禦力區塊 */}
                    <div className="flex flex-col gap-1 border p-2 rounded-md">
                        <div className="flex items-center gap-2 text-muted-foreground"><Shield className="h-4 w-4" /> 防禦力</div>
                        <div className="font-mono text-lg font-bold flex flex-wrap items-baseline gap-2">
                            <span>{finalDef}{diceDefStr}</span>
                            <span className="text-sm font-normal text-muted-foreground">{breakdownDef}</span>
                            {defBuffPercent !== 0 && (
                                <span className={cn("text-xs font-normal", defBuffPercent > 0 ? "text-green-400" : "text-red-400")}>
                                    {defBuffPercent > 0 ? `+${defBuffPercent.toFixed(0)}%` : `${defBuffPercent.toFixed(0)}%`}
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
};

const MonsterCard = ({ monster, rtdbHp }: { monster: Monster; rtdbHp: number | undefined}) => {
  const currentHp = rtdbHp ?? monster.hp;
  const isDefeated = currentHp <= 0;
  const maxHp = monster.originalHp ?? monster.hp;
  
  return (
    <Card 
        className={cn("overflow-hidden transition-all duration-300 flex flex-col relative md:min-w-0 min-w-[160px] shrink-0", 
            isDefeated && "grayscale opacity-50"
        )}
    >
       <div className="relative w-full aspect-square">
        {monster.imageUrl ? (
          <Image
            src={monster.imageUrl}
            alt={monster.name}
            fill
            className="object-cover"
            sizes="(max-width: 768px) 50vw, (max-width: 1200px) 33vw, 25vw"
          />
        ) : (
          <div className="w-full h-full bg-muted flex flex-col items-center justify-center text-muted-foreground">
            <ImageOff className="h-12 w-12" />
            <p className="mt-2 text-xs">No Image</p>
          </div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-black/60 p-2 text-white">
          <h4 className="font-bold">{monster.name}</h4>
        </div>
      </div>
      <CardContent className="p-3 space-y-2 flex-grow">
        <div className="space-y-1">
          <div className="flex justify-between items-center text-xs font-mono">
            <span className='flex items-center gap-1'><Heart className="h-3 w-3 text-red-400" /> HP</span>
            <span>{currentHp.toLocaleString()} / {(maxHp || 0).toLocaleString()}</span>
          </div>
          <Progress value={(currentHp / (maxHp > 0 ? maxHp : 1)) * 100} className="h-2 bg-red-500/20 [&>div]:bg-red-500" />
        </div>
        <div className="text-xs font-mono flex items-center justify-between text-muted-foreground">
           <span className='flex items-center gap-1'><Sword className="h-3 w-3" /> ATK</span>
           <span>{monster.atk}</span>
        </div>
      </CardContent>
    </Card>
  )
}

const ActionCooldown = ({ targetTime, onCooldownEnd }: { targetTime: number, onCooldownEnd: () => void }) => {
    const [remainingTime, setRemainingTime] = useState(0);
    const totalDuration = BATTLE_COOLDOWN_SECONDS * 1000;

    useEffect(() => {
        if (!targetTime || targetTime <= Date.now()) {
            setRemainingTime(0);
            onCooldownEnd();
            return;
        }
        let animationFrameId: number;
        const tick = () => {
            const now = Date.now();
            const left = targetTime - now;
            if (left <= 0) {
                setRemainingTime(0);
                onCooldownEnd();
            } else {
                setRemainingTime(left);
                animationFrameId = requestAnimationFrame(tick);
            }
        };
        tick();
        return () => cancelAnimationFrame(animationFrameId);
    }, [targetTime, onCooldownEnd]);

    if (remainingTime <= 0) return null;
    const progress = 100 - (remainingTime / totalDuration) * 100;

    return (
        <div className="p-2 space-y-1 w-full animate-in fade-in duration-300">
            <div className="flex justify-between text-xs font-mono text-muted-foreground px-1">
                <span>行動冷卻中...</span>
                <span>{(remainingTime / 1000).toFixed(1)}s</span>
            </div>
            <Progress value={progress} className="h-2" />
        </div>
    );
};

function TargetSelectionDialog({
  isOpen,
  onOpenChange,
  monsters,
  rtdbMonstersState,
  onSelectTarget,
  actionContext,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  monsters: Monster[];
  rtdbMonstersState: Record<string, number> | null;
  onSelectTarget: (monsterId: string) => void;
  actionContext: any;
}) {
  const getTitle = () => {
    if (!actionContext) return '選擇目標';
    switch (actionContext.type) {
      case 'attack':
        return '選擇攻擊目標';
      case 'skill_target':
        return '選擇技能目標';
      case 'item_target':
        return '選擇道具目標';
      default:
        return '選擇目標';
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{getTitle()}</DialogTitle>
        </DialogHeader>
        <div className="py-4 space-y-2 max-h-[60vh] overflow-y-auto">
          {monsters.map((monster) => {
            const currentHp = rtdbMonstersState?.[monster.monsterId] ?? monster.hp;
            const isDefeated = currentHp <= 0;
            return (
              <Button
                key={monster.monsterId}
                type="button"
                variant="outline"
                className="w-full justify-between h-14"
                onClick={(e) => {
                    e.preventDefault(); 
                    e.stopPropagation();
                    onSelectTarget(monster.monsterId)
                }}
                disabled={isDefeated}
              >
                <span className="font-semibold">{monster.name}</span>
                <span className="text-muted-foreground text-sm font-mono">
                  HP: {currentHp} / {monster.originalHp}
                </span>
              </Button>
            );
          })}
          {monsters.length === 0 && <p className="text-muted-foreground text-center">沒有可選擇的目標。</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
// --- 歷史共鬥紀錄檢視器 ---
function BattleHistoryViewer({ userId }: { userId: string }) {
  const [battles, setBattles] = useState<PlayerBattleSummary[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<PlayerBattleDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isDetailLoading, setIsDetailLoading] = useState(false);

  const [logDialogOpen, setLogDialogOpen] = useState(false);
  const [logs, setLogs] = useState<CombatLog[]>([]);
  const [historyLogFilter, setHistoryLogFilter] = useState<'all' | 'self'>('all');
  const [logLastDocId, setLogLastDocId] = useState<string | null>(null);
  const [logHasMore, setLogHasMore] = useState(true);
  const [isLogLoading, setIsLogLoading] = useState(false);

  useEffect(() => {
    const CACHE_KEY = 'battle_history_cache';
    const CACHE_TIME_KEY = 'battle_history_time';
    const TTL = 1000 * 60 * 60 * 24; // 1天

    // 嘗試讀快取
    try {
        const cachedTime = localStorage.getItem(CACHE_TIME_KEY);
        const cachedData = localStorage.getItem(CACHE_KEY);
        if (cachedData && cachedTime && (Date.now() - parseInt(cachedTime)) < TTL) {
            setBattles(JSON.parse(cachedData));
            setIsLoading(false);
            return;
        }
    } catch (e) {
        console.warn('Failed to read battle history cache:', e);
    }

    // 快取過期或不存在，重新抓
    getPlayerBattleHistory().then(result => {
        if (result.battles) {
            setBattles(result.battles);
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(result.battles));
                localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
            } catch (e) {
                console.warn('Failed to write battle history cache:', e);
            }
        }
        setIsLoading(false);
    });
}, []);

  const handleSelect = async (battleId: string) => {
      setIsDetailLoading(true);
      setSelectedDetail(null);
      const result = await getPlayerBattleDetail(battleId, userId);
      if (result.detail) setSelectedDetail(result.detail);
      setIsDetailLoading(false);
  };

  const fetchBattleLogs = async (isInitial: boolean, filter: 'all' | 'self', cursor: string | null) => {
      if (!selectedDetail) return;
      setIsLogLoading(true);
      try {
          const result = await getBattleLogs(
              selectedDetail.id,
              50,
              cursor,
              filter === 'self' ? userId : null
          );
          if (result.error) throw new Error(result.error);
          setLogs(prev => isInitial ? result.logs : [...prev, ...result.logs]);
          setLogLastDocId(result.lastDocId || null);
          setLogHasMore(!!result.lastDocId);
      } catch (e) {
          console.error(e);
      } finally {
          setIsLogLoading(false);
      }
  };

  const openLogDialog = () => {
      setLogs([]);
      setLogLastDocId(null);
      setLogHasMore(true);
      setHistoryLogFilter('all');
      setLogDialogOpen(true);
      fetchBattleLogs(true, 'all', null);
  };

  const switchFilter = (newFilter: 'all' | 'self') => {
      setHistoryLogFilter(newFilter);
      setLogs([]);
      setLogLastDocId(null);
      setLogHasMore(true);
      fetchBattleLogs(true, newFilter, null);
  };

  return (
      <>
      <Card>
          <CardHeader>
              <CardTitle className='font-headline'>歷史共鬥紀錄</CardTitle>
              <CardDescription>點擊戰場名稱查看您的戰績和該場戰役的詳細資訊。</CardDescription>
          </CardHeader>
          <CardContent>
              {isLoading ? (
                  <Skeleton className="h-40 w-full" />
              ) : battles.length === 0 ? (
                  <p className="text-muted-foreground text-center py-8">目前沒有歷史戰場紀錄。</p>
              ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <ScrollArea className="h-[400px] border rounded-md p-2">
                          <div className="space-y-2">
                              {battles.map(battle => (
                                  <Button
                                      key={battle.id}
                                      variant={selectedDetail?.id === battle.id ? 'default' : 'outline'}
                                      className="w-full justify-start h-auto py-2"
                                      onClick={() => handleSelect(battle.id)}
                                  >
                                      <div className="flex flex-col items-start gap-1">
                                          <span className="font-semibold">{battle.name}</span>
                                          <span className="text-xs text-muted-foreground">
                                              {battle.endTime ? new Date(battle.endTime).toLocaleDateString() : '-'}
                                          </span>
                                      </div>
                                  </Button>
                              ))}
                          </div>
                      </ScrollArea>

                      <div className="border rounded-md p-4 min-h-[400px]">
                          {isDetailLoading ? (
                              <Skeleton className="h-full w-full" />
                          ) : selectedDetail ? (
                              <div className="space-y-4">
                                  <div>
                                      <h3 className="font-bold text-lg">{selectedDetail.name}</h3>
                                      <p className="text-xs text-muted-foreground">
                                          {selectedDetail.startTime && new Date(selectedDetail.startTime).toLocaleString()} ~ {selectedDetail.endTime && new Date(selectedDetail.endTime).toLocaleString()}
                                      </p>
                                  </div>
                                  
                                  {selectedDetail.mySummary ? (
                                      <div className="p-3 border rounded-md bg-primary/10">
                                          <h4 className="font-semibold mb-2">您的戰績</h4>
                                          <div className="grid grid-cols-2 gap-2 text-sm">
                                              <div>
                                                  <div className="text-muted-foreground text-xs">總傷害</div>
                                                  <div className="font-mono font-bold text-lg">{selectedDetail.mySummary.totalDamage.toLocaleString()}</div>
                                              </div>
                                              <div>
                                                  <div className="text-muted-foreground text-xs">行動次數</div>
                                                  <div className="font-mono font-bold text-lg">{selectedDetail.mySummary.actionCount}</div>
                                              </div>
                                          </div>
                                      </div>
                                  ) : (
                                      <div className="p-3 border rounded-md text-center text-sm text-muted-foreground">
                                          您未參與此戰場
                                      </div>
                                  )}

                                  <Button variant="outline" size="sm" className="w-full" onClick={openLogDialog}>
                                      <History className="h-4 w-4 mr-2"/>查看戰鬥紀錄
                                  </Button>

                                  <div>
                                        <h4 className="font-semibold mb-2 text-sm">傷害榜</h4>
                                        {selectedDetail.topPlayers.length > 0 ? (
                                            <div className="space-y-3">
                                                {[
                                                    { id: 'yelu', label: '夜鷺', color: 'text-red-400', borderColor: 'border-red-400/30' },
                                                    { id: 'association', label: '協會', color: 'text-blue-400', borderColor: 'border-blue-400/30' },
                                                    { id: 'wanderer', label: '流浪者', color: 'text-lime-400', borderColor: 'border-lime-400/30' },
                                                ].map(faction => {
                                                  const players = selectedDetail.topPlayers.filter(p => p.factionId === faction.id).slice(0, 3);
                                                    if (players.length === 0) return null;
                                                    return (
                                                        <div key={faction.id} className={cn("border rounded-md p-2", faction.borderColor)}>
                                                            <h5 className={cn("text-xs font-semibold mb-1", faction.color)}>{faction.label}</h5>
                                                            <div className="space-y-1">
                                                                {players.map((p, i) => (
                                                                    <div key={i} className="flex items-center justify-between text-xs px-1">
                                                                        <span className="flex items-center gap-2">
                                                                            <span className="text-muted-foreground w-4">#{i + 1}</span>
                                                                            <span className={faction.color}>{p.roleName}</span>
                                                                        </span>
                                                                        <span className="font-mono">{p.totalDamage.toLocaleString()}</span>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        ) : <p className="text-xs text-muted-foreground text-center">無傷害資料</p>}
                                    </div>

                                    <div>
                                        <h4 className="font-semibold mb-2 text-sm">參戰災獸 ({selectedDetail.monsters.length})</h4>
                                        <div className="space-y-2">
                                            {[
                                                { id: 'yelu', label: '夜鷺', color: 'text-red-400' },
                                                { id: 'association', label: '協會', color: 'text-blue-400' },
                                                { id: 'common', label: '通用', color: 'text-muted-foreground' },
                                            ].map(faction => {
                                                const monsters = selectedDetail.monsters.filter(m => m.factionId === faction.id);
                                                if (monsters.length === 0) return null;
                                                return (
                                                    <div key={faction.id}>
                                                        <span className={cn("text-xs font-semibold", faction.color)}>{faction.label}</span>
                                                        <div className="flex flex-wrap gap-1 mt-1">
                                                            {monsters.map((m, i) => (
                                                                <Badge key={i} variant="outline" className="text-xs">{m.name}</Badge>
                                                            ))}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                              </div>
                          ) : (
                              <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
                                  請從左側選擇一場戰役查看詳情
                              </div>
                          )}
                      </div>
                  </div>
              )}
          </CardContent>
      </Card>

      <Dialog open={logDialogOpen} onOpenChange={setLogDialogOpen}>
          <DialogContent className="max-w-3xl max-h-[80vh] flex flex-col">
              <DialogHeader>
                  <DialogTitle>戰鬥紀錄：{selectedDetail?.name}</DialogTitle>
                  <DialogDescription asChild>
                      <div>
                          <Tabs value={historyLogFilter} onValueChange={(v) => switchFilter(v as 'all' | 'self')} className="mt-2">
                              <TabsList className="grid w-full grid-cols-2">
                                  <TabsTrigger value="all">全部</TabsTrigger>
                                  <TabsTrigger value="self">只看自己</TabsTrigger>
                              </TabsList>
                          </Tabs>
                      </div>
                  </DialogDescription>
              </DialogHeader>
              <div className="flex-1 overflow-auto p-3 border rounded-md bg-slate-950 text-slate-100 font-mono text-xs space-y-1">
                  {logs.length === 0 && !isLogLoading && (
                      <div className="text-center text-gray-500 py-8">尚無紀錄</div>
                  )}
                  {logs.map((log) => {
                      const faction = log.userOriginalFaction || log.userFaction || 'wanderer';
                      const roleName = log.roleName || '未知玩家';
                      const startsWithName = log.logData.startsWith(roleName);
                      const messageContent = startsWithName ? log.logData.substring(roleName.length) : log.logData;
                      return (
                          <div key={log.id} className="border-b border-gray-800 pb-1">
                              <span className="text-gray-500 mr-2">
                                  [{new Date(log.originalTimestamp || log.timestamp).toLocaleTimeString()}]
                              </span>
                              {startsWithName ? (
                                  <>
                                      <span className={cn(
                                          faction === 'yelu' ? 'text-red-400' :
                                          faction === 'association' ? 'text-blue-400' :
                                          'text-lime-400',
                                          'font-bold'
                                      )}>{roleName}</span>
                                      <span className="text-gray-300">{messageContent}</span>
                                  </>
                              ) : (
                                  <span className="text-gray-300">{log.logData}</span>
                              )}
                          </div>
                      );
                  })}
                  <div className="pt-2 flex justify-center">
                      {isLogLoading ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                      ) : logHasMore ? (
                          <Button variant="secondary" size="sm" onClick={() => fetchBattleLogs(false, historyLogFilter, logLastDocId)}>載入更多</Button>
                      ) : logs.length > 0 ? (
                          <span className="text-xs text-gray-600">-- 已顯示全部 --</span>
                      ) : null}
                  </div>
              </div>
          </DialogContent>
      </Dialog>
      </>
  );
}
// --- Main Page Component ---

export default function BattlegroundPage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const database = useDatabase();
  const { toast } = useToast();
  
  const battleLockClearedRef = useRef(false);
  const lastGameDataKeyRef = useRef<string>('');

  const [userData, setUserData] = useState<User | null>(null);
  const [isUserDataLoading, setIsUserDataLoading] = useState(true);
  const [localCooldownTarget, setLocalCooldownTarget] = useState(0);

  const fetchUserData = useCallback(async () => {
    if (!user || !firestore) return;
    setIsUserDataLoading(true);
    try {
      const userDoc = await getDoc(doc(firestore, `users/${user.uid}`));
      if (userDoc.exists()) {
        setUserData({ id: userDoc.id, ...userDoc.data() } as User);
      }
    } catch (e) {
      console.error("Failed to fetch user data:", e);
    } finally {
      setIsUserDataLoading(false);
    }
  }, [user, firestore]);

  useEffect(() => {
    if (user && firestore) {
      fetchUserData();
    }
  }, [fetchUserData]);

  const [staticData, setStaticData] = useState<{items: Item[], skills: Skill[]} | null>(null);
  const [isStaticDataLoading, setIsStaticDataLoading] = useState(true);

  // 🔥 關鍵修改：改用 State 儲存一次性讀取的戰場資料，移除 useDoc 監聽
  const [currentBattleId, setCurrentBattleId] = useState<string | null>(null);
  const [battleStaticData, setBattleStaticData] = useState<CombatEncounter | null>(null);
  const [isBattleLoading, setIsBattleLoading] = useState(true);

  // RTDB States
  const [rtdbParticipantState, setRtdbParticipantState] = useState<RtdbParticipant | null>(null);
  const [isRtdbParticipantLoading, setIsRtdbParticipantLoading] = useState(true);
  const [rtdbMonstersState, setRtdbMonstersState] = useState<Record<string, number> | null>(null);

  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [editingSkillName, setEditingSkillName] = useState('');

  const refreshBattleData = useCallback(async () => {
    if (!firestore) {
        setIsBattleLoading(false);
        return; 
    }
    
    setIsBattleLoading(true);
    try {
        const q = firestoreQuery(collection(firestore, 'combatEncounters'), orderBy('startTime', 'desc'), limit(1));
        const snapshot = await getDocs(q);
        if (!snapshot.empty) {
            const battleDoc = snapshot.docs[0];
            const battleData = { id: battleDoc.id, ...battleDoc.data() } as CombatEncounter;
            if (battleData.status === 'active' || battleData.status === 'preparing') {
              setBattleStaticData(battleData);
              setCurrentBattleId(battleDoc.id);
            } else {
              setBattleStaticData(null);
              setCurrentBattleId(null);
            }
        } else {
            setBattleStaticData(null);
            setCurrentBattleId(null);
        }
    } catch (e: any) {
        console.error("Failed to fetch battle data", e);
        toast({ variant: 'destructive', title: '錯誤', description: '無法讀取戰場資料' });
    } finally {
        setIsBattleLoading(false);
    }
  }, [firestore, toast]);

  useEffect(() => {
    if (firestore) {
        refreshBattleData();
    }
  }, [refreshBattleData, firestore]);

  // RTDB Listeners
  useEffect(() => {
    const battleStatus = battleStaticData?.status;
    const isBattleEffectivelyOver = !battleStatus || ['ended', 'closed'].includes(battleStatus);

    if (!database || !user || !currentBattleId || isBattleEffectivelyOver) {
      setRtdbParticipantState(null);
      setIsRtdbParticipantLoading(false);
      return;
    }

    setIsRtdbParticipantLoading(true);
    const participantRef = ref(database, `battle_state/${currentBattleId}/participants/${user.uid}`);
    
    const unsubscribe = onValue(
      participantRef,
      (snapshot) => {
        setRtdbParticipantState(snapshot.exists() ? snapshot.val() : null);
        setIsRtdbParticipantLoading(false);
      },
      (error) => {
        console.error("RTDB Participant read failed:", error);
        toast({
          variant: 'destructive',
          title: '錯誤',
          description: '無法讀取您的即時戰鬥狀態。請檢查您的網路連線或權限設定。',
        });
        setIsRtdbParticipantLoading(false);
      }
    );

    return () => off(participantRef, 'value', unsubscribe);
  }, [database, user, currentBattleId, toast, battleStaticData?.status]);

  useEffect(() => {
    const battleStatus = battleStaticData?.status;
    const isBattleEffectivelyOver = !battleStatus || ['ended', 'closed'].includes(battleStatus);

    if (!database || !currentBattleId || isBattleEffectivelyOver) {
        setRtdbMonstersState(null);
        return;
    }

    const monstersRef = ref(database, `battle_state/${currentBattleId}/monsters`);

    const listener = onValue(monstersRef, (snapshot) => {
        if (snapshot.exists()) {
            setRtdbMonstersState(snapshot.val());
        } else {
            setRtdbMonstersState({});
        }
    }, (error) => {
        console.error("RTDB Read Error (Monsters):", error);
        toast({
            title: "讀取災獸狀態失敗",
            description: "無法獲取即時災獸狀態，可能是權限或網路問題。",
            variant: "destructive"
        });
    });

    return () => off(monstersRef, 'value', listener);
}, [database, currentBattleId, toast, battleStaticData?.status]);
  
  useEffect(() => {
    const battleStatus = battleStaticData?.status;
    const isBattleEffectivelyOver = !battleStatus || ['ended', 'closed'].includes(battleStatus);

    if (!database || !currentBattleId || isBattleEffectivelyOver) {
        setBattleLogs([]);
        return;
    }

    setBattleLogs([]);
    let unsubscribe: (() => void) | null = null;

    const initLogs = async () => {
        // 階段一：一次性載入既有紀錄
        const initialQuery = query(
            ref(database, `battle_buffer/${currentBattleId}`),
            orderByChild('timestamp'),
            limitToLast(100)
        );
        
        const snapshot = await get(initialQuery);
        const initialLogs: CombatLog[] = [];
        snapshot.forEach((child) => {
            initialLogs.push({ id: child.key!, ...child.val() } as CombatLog);
        });
        
        // 最新的在前面
        setBattleLogs(initialLogs.reverse());

        // 階段二：只監聽「比最新一筆更新」的紀錄
        const lastTimestamp = initialLogs.length > 0 ? initialLogs[0].timestamp : 0;
        const newLogsQuery = query(
            ref(database, `battle_buffer/${currentBattleId}`),
            orderByChild('timestamp'),
            startAfter(lastTimestamp)
        );

        const listener = onChildAdded(newLogsQuery, (childSnapshot) => {
            const newLog = { id: childSnapshot.key!, ...childSnapshot.val() } as CombatLog;
            setBattleLogs(prevLogs => [newLog, ...prevLogs].slice(0, 100));
        }, (error) => {
            console.error("RTDB Read Error (New Logs):", error);
        });

        unsubscribe = () => off(newLogsQuery, 'child_added', listener);
    };

    initLogs().catch((error) => {
        console.error("RTDB Read Error (Initial Logs):", error);
        toast({
            title: "讀取戰鬥紀錄失敗",
            description: "無法獲取戰鬥紀錄，可能是權限或網路問題。",
            variant: "destructive"
        });
    });

    return () => {
        if (unsubscribe) unsubscribe();
    };
}, [database, currentBattleId, toast, battleStaticData?.status]);

  useEffect(() => {
    if (isUserDataLoading) return;

    const fid = userData?.factionId;
    const rid = userData?.raceId;

    if (!fid || !rid) {
        setIsStaticDataLoading(false);
        return;
    }

    const cacheKey = `${fid}_${rid}`;
    if (cacheKey === lastGameDataKeyRef.current) return; // 已經載入過，跳過

    async function fetchStaticData() {
        setIsStaticDataLoading(true);
        const { data, error } = await getGameData({ factionId: fid, raceId: rid });
        if (error) {
            toast({ variant: 'destructive', title: '錯誤', description: `無法載入遊戲資料: ${error}` });
        } else if (data) {
            setStaticData({ items: data.items, skills: data.skills });
            lastGameDataKeyRef.current = cacheKey; // 成功後才更新快取
        }
        setIsStaticDataLoading(false);
    }

    fetchStaticData();
  }, [userData?.factionId, userData?.raceId, isUserDataLoading, toast]);


  const allItems = staticData?.items;
  const availableSkills = useMemo(() => {
    if (!staticData?.skills) return [];
    // Admins can see all skills for testing purposes on the battleground
    if (userData?.isAdmin) {
      return staticData.skills;
    }
    // Regular players only see skills that are not hidden
    return staticData.skills.filter(skill => !skill.isHidden);
  }, [staticData?.skills, userData?.isAdmin]);

  const [battleLogs, setBattleLogs] = useState<CombatLog[]>([]);
  const [logFilter, setLogFilter] = useState<'all' | 'self'>('all');

  const displayedLogs = useMemo(() => {
    if (logFilter === 'self') return battleLogs.filter(log => log.userId === user?.uid);
    return battleLogs;
  }, [battleLogs, logFilter, user?.uid]);
  
  const [actionContext, setActionContext] = useState<{type: string, skillId?: string, itemId?: string} | null>(null);
  const [isProcessingAction, setIsProcessingAction] = useState(false);
  const [confirmation, setConfirmation] = useState<{show: boolean, action: (() => void) | null}>({show: false, action: null});

  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const [isTimeSynced, setIsTimeSynced] = useState(false);
  
  const [isOnCooldown, setIsOnCooldown] = useState(false);
  const [showTargetDialog, setShowTargetDialog] = useState(false);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  
  const [showEquipWarning, setShowEquipWarning] = useState(false);
  const [pendingActionAfterEquip, setPendingActionAfterEquip] = useState<(() => void) | null>(null);

  const fsParticipantData = useMemo(() => battleStaticData?.participants?.[user?.uid ?? ''], [battleStaticData, user]);

  useEffect(() => {
    getServerTime().then(serverTime => {
        setServerTimeOffset(serverTime - Date.now());
        setIsTimeSynced(true);
    });
  }, []);
  
  const cooldownTargetTime = useMemo(() => {
    let serverTarget = 0;
    if (isTimeSynced && userData?.lastBattleActionTime) {
        const lastActionTime = userData.lastBattleActionTime.toDate().getTime();
        const serverEndTime = lastActionTime + (BATTLE_COOLDOWN_SECONDS * 1000);
        serverTarget = serverEndTime - serverTimeOffset;
    }
    return Math.max(serverTarget, localCooldownTarget);
  }, [isTimeSynced, userData?.lastBattleActionTime, serverTimeOffset, localCooldownTarget]);

  const handleCooldownEnd = useCallback(() => setIsOnCooldown(false), []);

  useEffect(() => {
    if (isTimeSynced && cooldownTargetTime > Date.now()) {
      setIsOnCooldown(true);
    } else {
      setIsOnCooldown(false);
    }
  }, [cooldownTargetTime, isTimeSynced]);

  useEffect(() => {
    if (!confirmation.show) {
      document.body.style.pointerEvents = 'auto';
      document.body.style.overflow = '';
    }
  }, [confirmation.show]);
  
  const battleEndTime = useMemo(() => {
    if (!battleStaticData) return null;
    if (battleStaticData.status === 'active' && battleStaticData.startTime) {
      const startTime = typeof battleStaticData.startTime.toDate === 'function' 
        ? battleStaticData.startTime.toDate() 
        : new Date(battleStaticData.startTime as any);
      return new Date(startTime.getTime() + 24 * 60 * 60 * 1000);
    }
    return null;
  }, [battleStaticData]);

  const isBattleTimeOver = battleEndTime ? new Date() > battleEndTime : false;
  const isBattleActive = battleStaticData && !['ended', 'closed'].includes(battleStaticData.status) && !isBattleTimeOver;
  const isEquipmentLocked = rtdbParticipantState?.isLocked ?? false;
  
  const hasFallen = rtdbParticipantState?.currentHp !== undefined && rtdbParticipantState.currentHp <= 0;

  const currentEquippedItems = userData?.equipment || [];

  const handleToggleEquip = async (itemId: string) => {
    const item = allItems?.find(i => i.id === itemId);
    if (item?.raceId && item.raceId !== 'all' && item.raceId !== userData?.raceId) {
        toast({ variant: 'destructive', title: '無法裝備', description: `此裝備限定 ${item.raceId} 種族。` });
        return;
    }
    if (isEquipmentLocked) {
        toast({ variant: 'destructive', title: '行動已鎖定', description: '首次行動後無法更換裝備。' });
        return;
    }
    if (isProcessingAction) return;

    // 1. 計算新的裝備列表（與 server 邏輯一致）
    const currentEquipment = userData?.equipment || [];
    const isCurrentlyEquipped = currentEquipment.includes(itemId);
    let newEquipment: string[];

    if (isCurrentlyEquipped) {
        newEquipment = currentEquipment.filter((id: string) => id !== itemId);
    } else if (currentEquipment.length >= 2) {
        // 自動替換第一件（與 equipItem server action 邏輯一致）
        newEquipment = [currentEquipment[1], itemId];
    } else {
        newEquipment = [...currentEquipment, itemId];
    }

    // 2. 樂觀更新：立即更新本地 state
    setUserData(prev => prev ? { ...prev, equipment: newEquipment } : prev);

    // 3. 背景送出 server action
    try {
        const result = await equipItem(user!.uid, itemId, currentBattleId);
        if (result.error) {
            setUserData(prev => prev ? { ...prev, equipment: currentEquipment } : prev);
            toast({ variant: 'destructive', title: '裝備失敗', description: result.error });
        }
    } catch (e: any) {
        setUserData(prev => prev ? { ...prev, equipment: currentEquipment } : prev);
        toast({ variant: 'destructive', title: '錯誤', description: e.message });
    }
};

  const { inventoryEquipment, inventoryConsumables } = useMemo(() => {
    if (!userData?.items || !allItems) return { inventoryEquipment: [], inventoryConsumables: new Map() };
    const inventoryMap = new Map<string, number>();
    userData.items.forEach(id => inventoryMap.set(id, (inventoryMap.get(id) || 0) + 1));
    const equipment = allItems.filter(item => userData.items.includes(item.id) && item.itemTypeId === 'equipment');
    const consumables = new Map<string, { item: Item, count: number }>();
    allItems.forEach(item => {
      if (item.itemTypeId === 'consumable' && inventoryMap.has(item.id)) {
        consumables.set(item.id, { item, count: inventoryMap.get(item.id)! });
      }
    });
    return { inventoryEquipment: equipment, inventoryConsumables: consumables };
  }, [userData?.items, allItems]);


  const executeAttack = async (targetMonsterId: string) => {
    if (!user || !battleStaticData || isProcessingAction || hasFallen) return;
    setIsProcessingAction(true);
    try {
        const result = await performAttack({ userId: user.uid, battleId: battleStaticData.id, targetMonsterId });
        if (!result) {
          throw new Error("Server Action 回傳了 undefined (請檢查後端 catch 區塊)");
        }
        const { success, error, unlockedTitles } = result;
        if (error) throw new Error(error);

        if (unlockedTitles && unlockedTitles.length > 0) {
          toast({ title: '稱號解鎖！', description: `獲得稱號：${unlockedTitles.join(', ')}` });
        }
        
        fetchUserData();
        setLocalCooldownTarget(Date.now() + BATTLE_COOLDOWN_SECONDS * 1000);
        setIsOnCooldown(true);
    } catch (error: any) {
        console.error("Execute Attack Failed:", error);
        toast({ variant: 'destructive', title: '攻擊失敗', description: error.message });
    } finally {
        setIsProcessingAction(false);
        setActionContext(null);
    }
  }

  const handleUseSkill = async (skill: Skill, targetMonsterId?: string) => {
    if (!user || !battleStaticData || isProcessingAction || hasFallen || (rtdbParticipantState?.cooldowns && skill.id in rtdbParticipantState.cooldowns && rtdbParticipantState.cooldowns[skill.id] > 0)) return;
    
    setIsProcessingAction(true);
    try {
      const result = await useSkill({ userId: user.uid, battleId: battleStaticData.id, skillId: skill.id, targetMonsterId });
      if (!result) {
        throw new Error("Server Action 回傳了 undefined (請檢查後端 catch 區塊)");
      }
      const { success, error, logMessage, unlockedTitles } = result;
      if (error) throw new Error(error);

      if (unlockedTitles && unlockedTitles.length > 0) {
        toast({ title: '稱號解鎖！', description: `獲得稱號：${unlockedTitles.join(', ')}` });
      }
      toast({ title: '技能已使用', description: logMessage });
      fetchUserData();
      setLocalCooldownTarget(Date.now() + BATTLE_COOLDOWN_SECONDS * 1000);
      setIsOnCooldown(true);
    } catch (error: any) {
      console.error("Handle Use Skill Failed:", error);
      toast({ variant: 'destructive', title: '技能使用失敗', description: error.message });
    } finally {
      setIsProcessingAction(false);
      setActionContext(null);
    }
  };
  
  const handleSkillClick = (skill: Skill) => {
    setSkillMenuOpen(false);
    const action = () => {
      const requiresTarget = skill.effects.some(e => e.effectType === 'DIRECT_DMG' || e.effectType === 'CHANCE_DMG');
      if (requiresTarget) {
        setActionContext({ type: 'skill_target', skillId: skill.id });
        setShowTargetDialog(true);
      } else {
        handleUseSkill(skill);
      }
    };
    handleActionAttempt(action);
  };

  const handleUseBattleItem = async (item: Item, targetMonsterId?: string) => {
    if (!user || !battleStaticData || isProcessingAction || hasFallen) return;

    setIsProcessingAction(true);
    try {
      const result = await useBattleItem({ userId: user.uid, battleId: battleStaticData.id, itemId: item.id, targetMonsterId });
      if (!result) {
        throw new Error("Server Action 回傳了 undefined (請檢查後端 catch 區塊)");
      }
      const { success, error, logMessage, unlockedTitles } = result;
      if (error) throw new Error(error);
      
      if (unlockedTitles && unlockedTitles.length > 0) {
        toast({ title: '稱號解鎖！', description: `獲得稱號：${unlockedTitles.join(', ')}` });
      }
      toast({ title: '道具已使用', description: logMessage });
      // 樂觀更新：立即從本地移除已使用的道具
      setUserData(prev => {
          if (!prev) return prev;
          const updatedItems = [...(prev.items || [])];
          const idx = updatedItems.indexOf(item.id);
          if (idx !== -1) updatedItems.splice(idx, 1);
          return { ...prev, items: updatedItems };
      });
      fetchUserData();
      setLocalCooldownTarget(Date.now() + BATTLE_COOLDOWN_SECONDS * 1000);
      setIsOnCooldown(true);
    } catch (error: any) {
      console.error("Handle Use Item Failed:", error);
      toast({ variant: 'destructive', title: '道具使用失敗', description: error.message });
    } finally {
      setIsProcessingAction(false);
      setActionContext(null);
    }
  }
  
  const handleItemClick = (item: Item) => {
    setItemMenuOpen(false);
    const action = () => {
        const requiresTarget = item.effects.some(e => (e as CombatEffect).effectType === 'DIRECT_DMG' || (e as CombatEffect).effectType === 'CHANCE_DMG');
        if (requiresTarget) {
            setActionContext({ type: 'item_target', itemId: item.id });
            setShowTargetDialog(true);
        } else {
            handleUseBattleItem(item);
        }
    };
    handleActionAttempt(action);
  };

  const handleActionAttempt = (actionFn: () => void) => {
    if (isOnCooldown || isProcessingAction || hasFallen || isBattleTimeOver) return;

    if (currentEquippedItems.length === 0 && !isEquipmentLocked) {
        setPendingActionAfterEquip(() => actionFn);
        setShowEquipWarning(true);
        return;
    }

    if (isEquipmentLocked) {
      actionFn();
    } else {
      setConfirmation({ show: true, action: actionFn });
    }
  };

  const handleTargetSelected = (monsterId: string) => {
    setShowTargetDialog(false);
    if (!actionContext) return;
    const { type, skillId, itemId } = actionContext;

    switch (type) {
        case 'attack': executeAttack(monsterId); break;
        case 'skill_target':
            if (skillId) {
                const skill = availableSkills?.find(s => s.id === skillId);
                if (skill) handleUseSkill(skill, monsterId);
            }
            break;
        case 'item_target':
            if (itemId) {
                const item = allItems?.find(i => i.id === itemId);
                if (item) handleUseBattleItem(item, monsterId);
            }
            break;
    }
  };
  
  const handleSupportFaction = async (factionId: 'yelu' | 'association') => {
      // 1. 增加防止連點檢查
      if (isProcessingAction || !isWanderer || battleStaticData?.status === 'ended' || fsParticipantData?.supportedFaction || !user || !battleStaticData || !firestore || !userData) return;
      
      setIsProcessingAction(true); // 開啟鎖定狀態

      // 2. 🔥 樂觀更新 (Optimistic UI Update)
      // 不等伺服器回應，直接先修改本地的 battleStaticData，讓按鈕瞬間消失
      setBattleStaticData((prev) => {
          if (!prev) return null;
          return {
              ...prev,
              participants: {
                  ...prev.participants,
                  [user.uid]: {
                      ...(prev.participants?.[user.uid] || {}), // 保留既有資料
                      supportedFaction: factionId, // 強制寫入支援陣營
                      roleName: userData.roleName,
                      factionId: userData.factionId,
                  }
              }
          } as CombatEncounter;
      });

      const battleDocRef = doc(firestore, 'combatEncounters', battleStaticData.id);
      const updateData = {
          [`participants.${user.uid}.supportedFaction`]: factionId,
          [`participants.${user.uid}.roleName`]: userData.roleName,
          [`participants.${user.uid}.factionId`]: userData.factionId,
      };

      try {
        await updateDoc(battleDocRef, updateData);
        // refreshBattleData(); // 其實可以不用馬上 refresh，因為我們已經手動更新本地狀態了
        toast({ title: '支援陣營已確認', description: `您已選擇支援 ${factionId === 'yelu' ? '夜鷺' : '協會'} 陣營！` });
      } catch (serverError: any) {
        // 如果失敗，要把狀態改回來 (Rollback) - 這裡簡化處理，直接報錯並刷新
        const permissionError = new FirestorePermissionError({ path: battleDocRef.path, operation: 'update', requestResourceData: updateData });
        errorEmitter.emit('permission-error', permissionError);
        toast({ variant: 'destructive', title: '支援陣營失敗', description: '權限不足或發生網路錯誤。'});
        refreshBattleData(); // 失敗時重新抓取正確資料
      } finally {
        setIsProcessingAction(false);
      }
  }
  
  const { yeluMonsters, associationMonsters, commonMonsters } = useMemo(() => {
    if (!battleStaticData?.monsters) return { yeluMonsters: [], associationMonsters: [], commonMonsters: [] };
    return {
        yeluMonsters: battleStaticData.monsters.filter(m => m.factionId === 'yelu'),
        associationMonsters: battleStaticData.monsters.filter(m => m.factionId === 'association'),
        commonMonsters: battleStaticData.monsters.filter(m => m.factionId === 'common'),
    }
  }, [battleStaticData]);

  const attackableMonsters = useMemo(() => {
    if (!battleStaticData || !userData) return [];

    const playerFaction = userData.factionId;
    const effectiveFaction = playerFaction === 'wanderer' 
        ? fsParticipantData?.supportedFaction 
        : playerFaction;

    if (!effectiveFaction) return []; // 流浪者尚未選擇陣營，不可行動

    const factionMonsters = effectiveFaction === 'yelu' ? yeluMonsters : associationMonsters;

    return [...factionMonsters, ...commonMonsters].filter(m => (rtdbMonstersState?.[m.monsterId] ?? m.hp) > 0);
  }, [battleStaticData, userData, fsParticipantData, yeluMonsters, associationMonsters, commonMonsters, rtdbMonstersState]); 

  const allMonstersDefeated = useMemo(() => {
    if (!battleStaticData?.monsters || !rtdbMonstersState) return false;
    return battleStaticData.monsters.every(m => (rtdbMonstersState[m.monsterId] ?? m.hp) <= 0);
  }, [battleStaticData, rtdbMonstersState]);
  
  const quickStats = useMemo(() => {
    if (!userData) return { hp: 0, atk: 0, def: 0, diceAtk: '', diceDef: '', atkBuff: 0, defBuff: 0 };
    
    if (rtdbParticipantState?.snapshotStats) {
        const snap = rtdbParticipantState.snapshotStats;
        let atkMult = 1.0, dmgMult = 1.0;
        (rtdbParticipantState.buffs || []).forEach(buff => {
          if (buff.effectType === 'ATK_BUFF') atkMult += Number(buff.value);
          if (buff.effectType === 'ATK_DEBUFF') atkMult -= Number(buff.value);
          if (buff.effectType === 'DEF_BUFF') dmgMult += Number(buff.value);
          if (buff.effectType === 'DEF_DEBUFF') dmgMult -= Number(buff.value);
      });
      return {
          hp: rtdbParticipantState.currentHp ?? snap.maxHp,
          atk: Math.round(snap.atk * atkMult),
          def: Math.round(snap.def * Math.max(0, dmgMult)),
            diceAtk: (snap.diceAtk || []).length > 0 ? `+${snap.diceAtk.map((d: number) => `1D${d}`).join('+')}` : '',
            diceDef: (snap.diceDef || []).length > 0 ? `+${snap.diceDef.map((d: number) => `1D${d}`).join('+')}` : '',
            atkBuff: Math.round((atkMult - 1) * 100),
            defBuff: Math.round((dmgMult - 1) * 100),
        };
    }
    
    let equipHp = 0, equipAtk = 0, equipDef = 0;
    let atkMult = 1.0, defMult = 1.0, hpMult = 1.0;
    const diceAtkParts: string[] = [];
    const diceDefParts: string[] = [];
    (userData.equipment || []).forEach(itemId => {
        const item = allItems?.find(i => i.id === itemId);
        item?.effects?.forEach(effect => {
            if ('attribute' in effect) {
                const ae = effect as AttributeEffect;
                if (ae.attribute === 'hp' && ae.operator === '+') equipHp += Number(ae.value);
                if (ae.attribute === 'atk' && ae.operator === '+') equipAtk += Number(ae.value);
                if (ae.attribute === 'def' && ae.operator === '+') equipDef += Number(ae.value);
                if (ae.attribute === 'atk' && ae.operator === 'd') diceAtkParts.push(`1D${ae.value}`);
                if (ae.attribute === 'def' && ae.operator === 'd') diceDefParts.push(`1D${ae.value}`);
                if (ae.attribute === 'atk' && ae.operator === '*') atkMult += (Number(ae.value) - 1);
                if (ae.attribute === 'def' && ae.operator === '*') defMult += (Number(ae.value) - 1);
                if (ae.attribute === 'hp' && ae.operator === '*') hpMult += (Number(ae.value) - 1);
            }
        });
    });
    
    return {
        hp: Math.round((userData.attributes.hp + equipHp) * hpMult),
        atk: Math.round((userData.attributes.atk + equipAtk) * atkMult),
        def: Math.round((userData.attributes.def + equipDef) * defMult),
        diceAtk: diceAtkParts.length > 0 ? `+${diceAtkParts.join('+')}` : '',
        diceDef: diceDefParts.length > 0 ? `+${diceDefParts.join('+')}` : '',
        atkBuff: 0,
        defBuff: 0,
    };
  }, [userData, rtdbParticipantState, allItems]);

  const isInitialLoading = 
    (isUserLoading && !user) || 
    (isUserDataLoading && !userData) || 
    (isStaticDataLoading && !staticData) || 
    (isBattleLoading && !battleStaticData) || 
    (isRtdbParticipantLoading && !rtdbParticipantState);
  
  const isWanderer = userData?.factionId === 'wanderer';

  useEffect(() => {
    if (isInitialLoading || !user || !userData || !firestore) return;
    const isBattleEffectivelyOver = !battleStaticData || ['ended', 'closed'].includes(battleStaticData.status) || isBattleTimeOver;
    
    if (isBattleEffectivelyOver && userData.battleLock && !battleLockClearedRef.current) {
        battleLockClearedRef.current = true;
        const userRef = doc(firestore, 'users', user.uid);
        updateDoc(userRef, { battleLock: deleteField() })
            .then(() => fetchUserData())
            .catch(console.error);
    }
  }, [isInitialLoading, user, userData, firestore, battleStaticData, isBattleTimeOver, fetchUserData]);

  useEffect(() => {
    battleLockClearedRef.current = false;
  }, [currentBattleId]);

  if (isInitialLoading) {
    return <div className="grid grid-cols-1 lg:grid-cols-3 gap-6"><Skeleton className="lg:col-span-2 h-screen"/><Skeleton className="lg:col-span-1 h-screen"/></div>
  }
  
  const defaultTab = userData?.factionId === 'wanderer'
  ? (fsParticipantData?.supportedFaction === 'association' ? 'association' : 'yelu')
  : (userData?.factionId === 'association' ? 'association' : 'yelu');

  return (
    <>
      <AlertDialog
        open={confirmation.show}
        onOpenChange={(open) => {
          if (!open) {
            setConfirmation({ show: false, action: null });
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確認行動？</AlertDialogTitle>
            <AlertDialogDescription>
              首次行動後將鎖定裝備，無法更換。確認繼續嗎？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              type="button"
              onClick={(e) => {
                e.preventDefault();
                if (confirmation.action) {
                  confirmation.action();
                }
                setConfirmation({ show: false, action: null });
              }}
            >
              確認繼續
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TargetSelectionDialog 
        isOpen={showTargetDialog} 
        onOpenChange={setShowTargetDialog} 
        monsters={attackableMonsters} 
        rtdbMonstersState={rtdbMonstersState} 
        onSelectTarget={handleTargetSelected} 
        actionContext={actionContext} 
      />

      <Dialog open={showEquipWarning} onOpenChange={setShowEquipWarning}>
          <DialogContent className="max-w-md">
              <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-amber-500">
                      <Shield className="h-5 w-5" /> 
                      您尚未裝備任何物品！
                  </DialogTitle>
                  <DialogDescription>
                      裸體出戰非常危險。請先選擇要穿戴的裝備，完成後點擊下方按鈕繼續。
                  </DialogDescription>
              </DialogHeader>

              <ScrollArea className="h-[300px] border rounded-md p-2 mt-2">
                  <div className="space-y-2">
                      {inventoryEquipment.length > 0 ? (
                          inventoryEquipment.map(item => {
                              const isEquipped = currentEquippedItems.includes(item.id);
                              const isRaceMismatch = item.raceId && item.raceId !== 'all' && item.raceId !== userData?.raceId;
                              
                              return (
                                  <div 
                                      key={item.id}
                                      onClick={() => !isRaceMismatch && handleToggleEquip(item.id)}
                                      className={cn(
                                          'flex items-center justify-between p-3 border rounded-md cursor-pointer transition-all',
                                          isEquipped ? 'bg-primary/10 border-primary shadow-[0_0_10px_rgba(var(--primary),0.3)]' : 'hover:bg-muted',
                                          isRaceMismatch && 'opacity-50 cursor-not-allowed grayscale'
                                      )}
                                  >
                                      <div className="flex items-center gap-3">
                                          <div className="relative w-10 h-10 rounded-sm overflow-hidden bg-background">
                                              {item.imageUrl ? (
                                                  <Image src={item.imageUrl} alt={item.name} fill className="object-cover" />
                                              ) : <div className="w-full h-full bg-muted" />}
                                          </div>
                                          <div className="flex flex-col">
                                              <span className="font-bold text-sm">{item.name}</span>
                                              <span className="text-xs text-muted-foreground">
                                                  {item.effects?.map(e => formatEffect(e)).join(' ')}
                                              </span>
                                          </div>
                                      </div>
                                      
                                      {isEquipped ? (
                                          <CheckCircle2 className="h-5 w-5 text-primary" />
                                      ) : isRaceMismatch ? (
                                          <Badge variant="destructive" className="text-[10px]">限{item.raceId}</Badge>
                                      ) : (
                                          <div className="h-5 w-5 rounded-full border-2 border-muted-foreground/30" />
                                      )}
                                  </div>
                              );
                          })
                      ) : (
                          <div className="text-center py-10 text-muted-foreground">
                              您的背包裡沒有可用的裝備...
                          </div>
                      )}
                  </div>
              </ScrollArea>

              <div className="flex gap-3 mt-4">
                  <Button 
                      variant="outline" 
                      className="flex-1"
                      onClick={() => {
                          setShowEquipWarning(false);
                          setPendingActionAfterEquip(null);
                      }}
                  >
                      稍後再說
                  </Button>
                  <Button 
                      className="flex-1 bg-amber-600 hover:bg-amber-700 text-white"
                      onClick={() => {
                          setShowEquipWarning(false);
                          if (currentEquippedItems.length > 0 && pendingActionAfterEquip) {
                              setConfirmation({ show: true, action: pendingActionAfterEquip });
                          } else if (currentEquippedItems.length === 0) {
                              toast({ description: "您決定不穿裝備直接戰鬥！勇氣可嘉！" });
                              if (pendingActionAfterEquip) setConfirmation({ show: true, action: pendingActionAfterEquip });
                          }
                          setPendingActionAfterEquip(null);
                      }}
                  >
                      <Sword className="mr-2 h-4 w-4" />
                      穿好了，繼續行動
                  </Button>
              </div>
          </DialogContent>
      </Dialog>

    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
         {isBattleActive ? (
            <Card>
                <CardHeader>
                    <CardTitle className='font-headline'>戰場</CardTitle>
                </CardHeader>
                <CardContent>
              <Tabs defaultValue={defaultTab} className="w-full">
                <TabsList className="grid w-full grid-cols-2"><TabsTrigger value="yelu">夜鷺戰場</TabsTrigger><TabsTrigger value="association">協會戰場</TabsTrigger></TabsList>
                <TabsContent value="yelu" className="mt-4">
                <div className="md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-4 flex gap-4 overflow-x-auto pb-4">
                 {[...yeluMonsters, ...commonMonsters]
                  .map((monster) => <MonsterCard key={monster.monsterId} monster={monster} rtdbHp={rtdbMonstersState?.[monster.monsterId]} />)}
                </div>
              </TabsContent>
              <TabsContent value="association" className="mt-4">
                <div className="md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-4 flex gap-4 overflow-x-auto pb-4">
                 {[...associationMonsters, ...commonMonsters]
                 .map((monster) => <MonsterCard key={monster.monsterId} monster={monster} rtdbHp={rtdbMonstersState?.[monster.monsterId]}/>)}
                </div>
              </TabsContent>
              </Tabs>
              {isWanderer && battleStaticData?.status !== 'ended' && !fsParticipantData?.supportedFaction && (
                  <Card><CardHeader><CardTitle>流浪者支援選擇</CardTitle><CardDescription>選擇一個陣營進行支援。一旦選定，本次戰鬥中將無法更改。</CardDescription></CardHeader><CardContent className="flex gap-4"><Button type="button" onClick={() => handleSupportFaction('yelu')} variant={'outline'} className="w-full" disabled={isProcessingAction}>支援夜鷺</Button><Button type="button" onClick={() => handleSupportFaction('association')} variant={'outline'} className="w-full" disabled={isProcessingAction}>支援協會</Button></CardContent></Card>
              )}
              <Card className="border-muted">
              <CardContent className="py-3 flex items-center gap-4 text-sm font-mono flex-wrap">
                  <span className="flex items-center gap-1 text-green-400"><Heart className="h-3 w-3" /> {quickStats.hp}</span>
                  <span className="flex items-center gap-1 text-orange-400">
                        <Sword className="h-3 w-3" /> {quickStats.atk}{quickStats.diceAtk}
                        {quickStats.atkBuff !== 0 && <span className={quickStats.atkBuff > 0 ? 'text-green-400' : 'text-red-400'}>({quickStats.atkBuff > 0 ? '+' : ''}{quickStats.atkBuff}%)</span>}
                  </span>
                  <span className="flex items-center gap-1 text-blue-400">
                        <Shield className="h-3 w-3" /> {quickStats.def}{quickStats.diceDef}
                        {quickStats.defBuff !== 0 && <span className={quickStats.defBuff > 0 ? 'text-green-400' : 'text-red-400'}>({quickStats.defBuff > 0 ? '+' : ''}{quickStats.defBuff}%)</span>}
                  </span>
              </CardContent>
              </Card>
              
              <Card>
                <CardHeader>
                  <CardTitle>行動</CardTitle>
                  <CardDescription>所有行動皆有20秒的共用冷卻時間。只有攻擊算一個回合，使用技能跟道具都不計入回合。</CardDescription>
                </CardHeader>
                <CardContent className="flex items-center gap-4">
                    <Button type="button" size="lg" onClick={() => handleActionAttempt(() => { setActionContext({ type: 'attack' }); setShowTargetDialog(true); })} disabled={battleStaticData?.status !== 'active' || hasFallen || isOnCooldown || isProcessingAction || isBattleTimeOver|| attackableMonsters.length === 0}>{isProcessingAction && actionContext?.type === 'attack' ? '處理中...' : '攻擊'}</Button>
                    <DropdownMenu open={skillMenuOpen} onOpenChange={setSkillMenuOpen}><DropdownMenuTrigger asChild><Button type="button" size="lg" variant="outline" disabled={battleStaticData?.status !== 'active' || hasFallen || isOnCooldown || isProcessingAction || isBattleTimeOver|| attackableMonsters.length === 0}>技能</Button></DropdownMenuTrigger><DropdownMenuContent>{availableSkills && availableSkills.length > 0 ? availableSkills.map(skill => { const customName = userData?.customSkillNames?.[skill.id]; const displayName = customName && customName.trim() !== '' ? customName : skill.name; const cooldownTurns = rtdbParticipantState?.cooldowns?.[skill.id] || 0; const isCoolingDown = cooldownTurns > 0; return (<TooltipProvider key={skill.id}><Tooltip><TooltipTrigger asChild><DropdownMenuItem onSelect={() => handleSkillClick(skill)} disabled={isCoolingDown || hasFallen || isOnCooldown || isProcessingAction || battleStaticData?.status !== 'active' || isBattleTimeOver} className="justify-between"><span>{displayName}</span><span className="text-xs text-muted-foreground">{isCoolingDown ? `冷卻中 (${cooldownTurns} 回合)` : `CD: ${skill.cooldown} 回合`}</span></DropdownMenuItem></TooltipTrigger><TooltipContent side="right" className="max-w-xs"><p className="font-bold">{displayName} {customName && `(${skill.name})`}</p><p className="text-xs text-muted-foreground mb-2">{skill.description}</p><div className="border-t pt-2 mt-2">{skill.effects.map((effect, i) => (<p key={i} className="text-xs">{formatEffect(effect)}</p>))}</div></TooltipContent></Tooltip></TooltipProvider>)}) : <DropdownMenuItem disabled>沒有可用的技能。</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>
                    <DropdownMenu open={itemMenuOpen} onOpenChange={setItemMenuOpen}><DropdownMenuTrigger asChild><Button type="button" size="lg" variant="outline" disabled={battleStaticData?.status !== 'active' || hasFallen || isOnCooldown || isProcessingAction || isBattleTimeOver|| attackableMonsters.length === 0}>道具</Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuLabel>選擇戰鬥道具</DropdownMenuLabel><DropdownMenuSeparator />{[...inventoryConsumables.values()].length > 0 ? [...inventoryConsumables.values()].map(({ item, count }) => (<TooltipProvider key={item.id}><Tooltip><TooltipTrigger asChild><DropdownMenuItem onSelect={() => handleItemClick(item)} disabled={hasFallen || isOnCooldown || isProcessingAction || battleStaticData?.status !== 'active' || isBattleTimeOver} className="justify-between"><span>{item.name}</span><span className="text-xs text-muted-foreground font-mono">x{count}</span></DropdownMenuItem></TooltipTrigger><TooltipContent side="left" className="max-w-xs"><p className="font-bold">{item.name}</p><p className="text-xs text-muted-foreground mb-2">{item.description}</p><div className="border-t pt-2 mt-2">{item.effects.map((effect, i) => (<p key={i} className="text-xs">{formatEffect(effect)}</p>))}</div></TooltipContent></Tooltip></TooltipProvider>)) : <DropdownMenuItem disabled>沒有可用的戰鬥道具。</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>
                    <ActionCooldown targetTime={cooldownTargetTime} onCooldownEnd={handleCooldownEnd} />
                </CardContent>
                {rtdbParticipantState?.cooldowns && Object.values(rtdbParticipantState.cooldowns).some(v => v > 0) && (
                    <CardFooter className="pt-0">
                        <div className="flex flex-wrap gap-2 w-full">
                            {availableSkills?.map(skill => {
                                const cd = rtdbParticipantState?.cooldowns?.[skill.id] || 0;
                                if (cd <= 0) return null;
                                const customName = userData?.customSkillNames?.[skill.id];
                                const displayName = customName && customName.trim() !== '' ? customName : skill.name;
                                return (
                                    <Badge key={skill.id} variant="outline" className="text-xs text-muted-foreground">
                                        {displayName}: {cd} 回合
                                    </Badge>
                                );
                            })}
                        </div>
                    </CardFooter>
                )}
              </Card>
              <Card>
                <CardHeader>
                  <div className="flex flex-row items-center justify-between">
                    <CardTitle>共鬥紀錄</CardTitle>
                    <Tabs value={logFilter} onValueChange={(value) => setLogFilter(value as 'all' | 'self')}>
                        <TabsList className="grid w-full grid-cols-2">
                            <TabsTrigger value="all">全部</TabsTrigger>
                            <TabsTrigger value="self">只看自己</TabsTrigger>
                        </TabsList>
                    </Tabs>
                  </div>
                </CardHeader>
                <CardContent>
                <ScrollArea className="h-64">
                    <div className="space-y-3 text-sm font-mono pr-4">
                        {displayedLogs && displayedLogs.length > 0 ? (
                        displayedLogs.map((log) => {
                            const isSelf = log.userId === user?.uid;
                            const faction = log.userOriginalFaction || log.userFaction || 'wanderer';
                            let nameColorClass = 'text-gray-400';

                            switch (faction) {
                            case 'yelu':
                                nameColorClass = 'text-red-400';
                                break;
                            case 'association':
                                nameColorClass = 'text-blue-400';
                                break;
                            case 'wanderer':
                                nameColorClass = 'text-lime-400';
                                break;
                            }

                            const roleName = log.roleName || '未知玩家';
                            const startsWithName = log.logData.startsWith(roleName);
                            const messageContent = startsWithName ? log.logData.substring(roleName.length) : log.logData;

                            return (
                            <p key={log.id} className={cn(isSelf ? "text-amber-300" : "text-gray-200")}>
                                <span className="text-muted-foreground/80 mr-2">
                                [{new Date(log.timestamp).toLocaleTimeString()}]
                                </span>
                                
                                {startsWithName ? (
                                <>
                                    <span className={cn("font-bold", nameColorClass)}>
                                    {roleName}
                                    </span>
                                    <span>{messageContent}</span>
                                </>
                                ) : (
                                <span>{log.logData}</span>
                                )}
                            </p>
                            );
                        })
                        ) : (
                        <p className="text-muted-foreground text-center">戰鬥尚未開始...</p>
                        )}
                        
                        {hasFallen && (
                        <p className="text-red-500 font-bold">
                            [{new Date().toLocaleTimeString()}] 您的HP已歸零，無法繼續行動。
                        </p>
                        )}
                    </div>
                </ScrollArea>
              </CardContent></Card>
                </CardContent>
            </Card>
          ) : (
            <>
              <Card className="flex flex-col items-center justify-center"><CardHeader className="text-center py-8"><CardTitle className="font-headline text-2xl">共鬥尚未開放</CardTitle><CardDescription>請等待管理員開啟下一場戰鬥。</CardDescription></CardHeader></Card>
              {user && <BattleHistoryViewer userId={user.uid} />}
            </>
          )}
        </div>
        <div className="lg:col-span-1 space-y-6">
            <BattleTimer battle={battleStaticData} onRefresh={refreshBattleData} />
            {userData && <PlayerStatus userData={userData} rtdbParticipant={rtdbParticipantState} fsEquippedItems={currentEquippedItems} allItems={allItems} />}
            <Tabs defaultValue="equipment" className="w-full"><TabsList className="grid w-full grid-cols-3"><TabsTrigger value="equipment">裝備</TabsTrigger><TabsTrigger value="items">道具</TabsTrigger><TabsTrigger value="skills">技能</TabsTrigger></TabsList>
                <TabsContent value="equipment" className="mt-4"><Card><CardHeader><CardTitle className='text-base'>裝備欄</CardTitle><CardDescription className='text-xs'>點擊以裝備或卸下，最多兩件。</CardDescription></CardHeader><CardContent className="p-4 space-y-2"><TooltipProvider>{inventoryEquipment.length > 0 ? inventoryEquipment.map(item => {
                    const isEquipped = currentEquippedItems.includes(item.id);
                    const isRaceMismatch = item.raceId && item.raceId !== 'all' && item.raceId !== userData?.raceId;
                    return (<Tooltip key={item.id} delayDuration={100}><TooltipTrigger asChild><div className={cn('flex items-center justify-between p-3 border rounded-md cursor-pointer transition-colors', isEquipped ? 'bg-primary/10 border-primary' : 'hover:bg-muted', (isEquipmentLocked || isRaceMismatch) && 'cursor-not-allowed opacity-60')} onClick={() => handleToggleEquip(item.id)}><div className="flex items-center gap-2">{item.imageUrl && <Image src={item.imageUrl} alt={item.name} width={32} height={32} className="rounded-sm object-cover"/>}<span>{item.name}</span>{isRaceMismatch && <Badge variant="destructive" className="text-[10px] h-5 ml-2">限{item.raceId}</Badge>}</div>{isEquipped && <CheckCircle2 className="h-5 w-5 text-primary" />}</div></TooltipTrigger><TooltipContent side="left"><p className="font-bold">{item.name}</p><p className="text-xs text-muted-foreground">{item.description}</p>{isRaceMismatch && <p className={cn("text-xs mt-1 text-red-500 font-bold")}>種族限制: {item.raceId}</p>}<div className="mt-2 text-xs">{item.effects?.map((effect, i) => <div key={i}>{formatEffect(effect)}</div>)}</div></TooltipContent></Tooltip>)
                }) : <p className="text-muted-foreground text-sm text-center py-4">沒有可裝備的物品。</p>}</TooltipProvider></CardContent></Card></TabsContent>
                <TabsContent value="items" className="mt-4"><Card><CardContent className="p-4 space-y-2">{isStaticDataLoading ? <Skeleton className="h-20 w-full" /> : inventoryConsumables.size > 0 ? Array.from(inventoryConsumables.values()).map(({ item, count }) => (<TooltipProvider key={item.id}><Tooltip><TooltipTrigger asChild><div className="flex items-center justify-between p-2 border rounded-md"><div className="flex items-center gap-2">{item.imageUrl && <Image src={item.imageUrl} alt={item.name} width={32} height={32} className="rounded-sm object-cover"/>}<span>{item.name}</span></div><span className="text-sm text-muted-foreground font-mono">x{count}</span></div></TooltipTrigger><TooltipContent side="left" className="max-w-xs"><p className="font-bold">{item.name}</p><p className="text-xs text-muted-foreground mb-2">{item.description}</p><div className="border-t pt-2 mt-2">{item.effects.map((effect, i) => (<p key={i} className="text-xs">{formatEffect(effect)}</p>))}</div></TooltipContent></Tooltip></TooltipProvider>)) : <p className="text-muted-foreground text-sm text-center py-4">沒有可用的戰鬥道具。</p>}</CardContent></Card></TabsContent>
                <TabsContent value="skills" className="mt-4">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">技能列表</CardTitle>
                    </CardHeader>
                    <CardContent className="p-4 space-y-2">
                      {isStaticDataLoading ? (
                        <Skeleton className="h-20 w-full" />
                      ) : availableSkills && availableSkills.length > 0 ? (
                        availableSkills.map((skill) => {
                          const customName = userData?.customSkillNames?.[skill.id];
                          const displayName = customName && customName.trim() !== '' ? customName : skill.name;
                          const cooldownTurns = rtdbParticipantState?.cooldowns?.[skill.id] || 0;
                          const isCoolingDown = cooldownTurns > 0;
                          const isBattleLocked = !!userData?.battleLock;
                
                          const handleStartEditing = () => {
                            if (isBattleLocked) {
                              toast({ variant: 'destructive', title: '戰鬥中無法修改', description: '您已在戰鬥鎖定狀態，無法修改技能名稱。'});
                              return;
                            }
                            setEditingSkillId(skill.id);
                            setEditingSkillName(displayName);
                          };
                
                          const handleCancelEditing = () => {
                            setEditingSkillId(null);
                            setEditingSkillName('');
                          };
                
                          const handleSaveSkillName = async () => {
                            if (!user || editingSkillId === null) return;
                            setIsProcessingAction(true);
                            try {
                              const result = await updateSkillCustomName({ userId: user.uid, skillId: editingSkillId, customName: editingSkillName });
                              if (result.error) throw new Error(result.error);
                              toast({ title: '成功', description: '技能名稱已更新。' });
                              fetchUserData();
                              handleCancelEditing();
                            } catch (e: any) {
                              toast({ variant: 'destructive', title: '更新失敗', description: e.message });
                            } finally {
                              setIsProcessingAction(false);
                            }
                          };
                
                          return (
                            <TooltipProvider key={skill.id}>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <div className="flex items-center justify-between p-2 border rounded-md">
                                    {editingSkillId === skill.id ? (
                                      <div className="flex-1 flex items-center gap-2">
                                        <Input value={editingSkillName} onChange={(e) => setEditingSkillName(e.target.value)} className="h-8" maxLength={12} />
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={handleSaveSkillName} disabled={isProcessingAction}>
                                          <Check className="h-4 w-4" />
                                        </Button>
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={handleCancelEditing}>
                                          <X className="h-4 w-4" />
                                        </Button>
                                      </div>
                                    ) : (
                                      <>
                                        <span className="font-medium">{displayName}</span>
                                        <div className="flex items-center gap-2">
                                          <Tooltip>
                                            <TooltipTrigger asChild>
                                              <div> {/* Wrapper for disabled button */}
                                                <Button size="icon" variant="ghost" className="h-7 w-7" onClick={handleStartEditing} disabled={isBattleLocked}>
                                                  <Edit className="h-4 w-4" />
                                                </Button>
                                              </div>
                                            </TooltipTrigger>
                                            {isBattleLocked && <TooltipContent><p>戰鬥中無法修改</p></TooltipContent>}
                                          </Tooltip>
                                          <span className="text-xs text-muted-foreground w-28 text-right">{isCoolingDown ? `冷卻中 (${cooldownTurns} 回合)` : `CD: ${skill.cooldown} 回合`}</span>
                                        </div>
                                      </>
                                    )}
                                  </div>
                                </TooltipTrigger>
                                <TooltipContent side="left" className="max-w-xs">
                                  <p className="font-bold">{displayName} {customName && `(${skill.name})`}</p>
                                  <p className="text-xs text-muted-foreground mb-2">{skill.description}</p>
                                  <div className="border-t pt-2 mt-2">{skill.effects.map((effect, i) => (<p key={i} className="text-xs">{formatEffect(effect)}</p>))}</div>
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          );
                        })
                      ) : (
                        <p className="text-muted-foreground text-sm text-center py-4">沒有可用的技能。</p>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
            </Tabs>
        </div>
    </div>
    </>
  );
}
