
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
import { Heart, Shield, Sword, Timer, CheckCircle2, Package, WandSparkles, Bird, Users, EyeOff, Sparkles, AlertCircle } from 'lucide-react';
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useUser, useFirestore, useDoc, useMemoFirebase, useDatabase, errorEmitter, FirestorePermissionError } from '@/firebase';
import { doc, collection, query as firestoreQuery, orderBy, limit, getDocs, updateDoc, deleteField } from 'firebase/firestore';
import { ref, onValue, off, query, limitToLast, orderByChild } from 'firebase/database';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FACTIONS, RACES } from '@/lib/game-data';
import type { CombatEncounter, User, Item, Skill, Monster, CombatLog, AttributeEffect, CombatEffect } from '@/lib/types';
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const BATTLE_COOLDOWN_SECONDS = 20;

// --- Sub-components for better organization ---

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
        case 'HEAL':
            desc += `恢復 ${combatEffect.value} HP`;
            break;
        case 'COST':
            desc += `消耗 ${combatEffect.value} HP`;
            break;
        case 'DIRECT_DMG':
            desc += `造成 ${combatEffect.value} 點直接傷害`;
            break;
        case 'CHANCE_DMG':
             desc = `${combatEffect.probability || 100}%機率造成 ${combatEffect.value} 點傷害`;
            break;
        case 'ATK_BUFF':
            desc += `提升攻擊力 ${Number(combatEffect.value) * 100}%`;
            break;
        case 'DEF_BUFF':
            desc += `減少受到傷害 ${Number(combatEffect.value) * 100}%`;
            break;
        case 'ATK_DEBUFF':
            desc += `降低攻擊力 ${Number(combatEffect.value) * 100}%`;
            break;
        case 'DEF_DEBUFF':
            desc += `增加受到傷害 ${Number(combatEffect.value) * 100}%`;
            break;
        default:
             return '未知效果';
    }
    if (combatEffect.duration) {
        desc += `，持續 ${combatEffect.duration} 回合`;
    }
     if ('turnsLeft' in effect && (effect as any).turnsLeft > 0) {
        desc += ` (剩餘 ${(effect as any).turnsLeft} 回合)`;
    }
    return desc;
}


const BattleTimer = ({ battle, onRefresh }: { battle: CombatEncounter | null, onRefresh: () => void }) => {
    const [timeLeft, setTimeLeft] = useState('00:00:00');
    const [isExpired, setIsExpired] = useState(false);

    useEffect(() => {
        if (!battle) return;

        let targetTime: Date | null = null;
        if (battle.status === 'preparing' && battle.preparationEndTime) {
            targetTime = battle.preparationEndTime.toDate();
        } else if (battle.status === 'active' && battle.startTime) {
            const startTime = battle.startTime.toDate();
            targetTime = new Date(startTime.getTime() + 24 * 60 * 60 * 1000); // 24 hours from start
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
    
    useEffect(() => {
      if(battle?.id) setIsExpired(false);
    }, [battle?.id])


    if (!battle || (battle.status !== 'preparing' && battle.status !== 'active')) {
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


const PlayerStatus = ({ userData, battleHP, equippedItems, activeBuffs, allItems }: { userData: User | null; battleHP: number | undefined; equippedItems: string[]; activeBuffs: any[], allItems: Item[] | null }) => {
    const { finalAtk, baseAtk, equipAtk, diceAtkString, atkBuffPercent, finalDef, baseDef, equipDef, diceDefString, incomingDamagePercent, finalHP } = useMemo(() => {
        if (!userData || !allItems) {
             return { finalAtk: 0, baseAtk: 0, equipAtk: 0, diceAtkString: '', atkBuffPercent: 0, finalDef: 0, baseDef: 0, equipDef: 0, diceDefString: '', incomingDamagePercent: 0, finalHP: 0 };
        }

        let baseAtk = userData.attributes.atk;
        let baseDef = userData.attributes.def;
        let baseHP = userData.attributes.hp;

        let equipAtk = 0;
        let atkMultiplier = 1;
        let equipDef = 0;
        let incomingDamageMultiplier = 1.0;
        let equipHP = 0;
        let diceAtkParts: string[] = [];
        let diceDefParts: string[] = [];

        (equippedItems || []).forEach(itemId => {
            const item = allItems.find(i => i.id === itemId);
            if (item) {
                item.effects?.forEach(effect => {
                    if ('attribute' in effect) {
                        const attrEffect = effect as AttributeEffect;
                        if (attrEffect.attribute === 'atk') {
                            if (attrEffect.operator === '+') equipAtk += Number(attrEffect.value);
                            else if (attrEffect.operator === '*') atkMultiplier *= Number(attrEffect.value);
                            else if (attrEffect.operator === 'd') diceAtkParts.push(String(attrEffect.value));
                        }
                        if (attrEffect.attribute === 'def') {
                             if (attrEffect.operator === '+') equipDef += Number(attrEffect.value);
                             else if (attrEffect.operator === 'd') diceDefParts.push(String(attrEffect.value));
                        }
                        if (attrEffect.attribute === 'hp') {
                            if (attrEffect.operator === '+') equipHP += Number(attrEffect.value);
                        }
                    }
                });
            }
        });
        
        (activeBuffs || []).forEach(buff => {
            if (buff.effectType === 'ATK_BUFF') atkMultiplier += Number(buff.value);
            if (buff.effectType === 'ATK_DEBUFF') atkMultiplier -= Number(buff.value);
            if (buff.effectType === 'DEF_BUFF') incomingDamageMultiplier -= Number(buff.value);
            if (buff.effectType === 'DEF_DEBUFF') incomingDamageMultiplier += Number(buff.value);
        });

        const diceAtkString = diceAtkParts.length > 0 ? `+${diceAtkParts.join('+')}` : '';
        const diceDefString = diceDefParts.length > 0 ? `+${diceDefParts.join('+')}` : '';
        
        const finalHP = baseHP + equipHP;
        const finalAtk = Math.round((baseAtk + equipAtk)); // Multiplier is shown separately
        const finalDef = baseDef + equipDef;

        const atkBuffPercent = (atkMultiplier - 1) * 100;
        const incomingDamagePercent = (incomingDamageMultiplier - 1) * 100;

        return {
            finalAtk, baseAtk, equipAtk, diceAtkString, atkBuffPercent,
            finalDef, baseDef, equipDef, diceDefString, incomingDamagePercent,
            finalHP,
        };
    }, [userData, equippedItems, allItems, activeBuffs]);
    
    if (!userData) {
        return <Skeleton className="h-48 w-full" />;
    }

    const maxHP = finalHP;
    const currentHP = battleHP !== undefined ? battleHP : maxHP;

    return (
        <Card>
            <CardHeader>
                <CardTitle>玩家狀態</CardTitle>
                <CardDescription>您目前的戰鬥數值</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {activeBuffs.length > 0 && (
                    <div className="space-y-2">
                        <h4 className="text-sm font-semibold flex items-center gap-2"><Sparkles className="h-4 w-4 text-yellow-400" />目前效果</h4>
                        <div className="flex flex-wrap gap-2">
                            {activeBuffs.map((buff, i) => (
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
                    <p className="text-xs text-muted-foreground text-center pt-1">HP歸零後無法恢復，將視為受傷狀態無法重回戰場。</p>
                </div>
                <div className="grid grid-cols-1 gap-4">
                   <div className="flex flex-col gap-1 border p-2 rounded-md">
                        <div className="flex items-center gap-2 text-muted-foreground"><Sword className="h-4 w-4" /> 攻擊力</div>
                        <div className="font-mono text-lg font-bold">
                            {`${finalAtk}${diceAtkString}`} 
                            <span className="text-sm font-normal text-muted-foreground"> ({baseAtk} + {equipAtk})</span>
                            {atkBuffPercent !== 0 && (
                                <span className={cn("text-sm font-normal", atkBuffPercent > 0 ? "text-green-400" : "text-red-400")}>
                                    {atkBuffPercent > 0 ? ` +${atkBuffPercent.toFixed(0)}%` : ` ${atkBuffPercent.toFixed(0)}%`}
                                </span>
                            )}
                        </div>
                    </div>
                    <div className="flex flex-col gap-1 border p-2 rounded-md">
                        <div className="flex items-center gap-2 text-muted-foreground"><Shield className="h-4 w-4" /> 防禦力</div>
                         <div className="font-mono text-lg font-bold">
                            {`${finalDef}${diceDefString}`}
                            <span className="text-sm font-normal text-muted-foreground"> ({baseDef} + {equipDef})</span>
                             {incomingDamagePercent !== 0 && (
                                <span className={cn("text-sm font-normal", incomingDamagePercent > 0 ? "text-red-400" : "text-green-400")}>
                                    (受到傷害 {incomingDamagePercent > 0 ? `+${incomingDamagePercent.toFixed(0)}%` : `${incomingDamagePercent.toFixed(0)}%`})
                                </span>
                            )}
                        </div>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
};

const MonsterCard = ({ monster, isAttackable }: { monster: Monster; isAttackable: boolean;}) => {
  const isDefeated = monster.hp <= 0;
  const maxHp = monster.originalHp ?? monster.hp;
  
  return (
    <Card 
        className={cn("overflow-hidden transition-all duration-300 flex flex-col relative md:min-w-0 min-w-[75%] shrink-0", 
            isDefeated && "grayscale opacity-50",
            !isAttackable && "cursor-not-allowed"
        )}
    >
       <div className="relative aspect-square w-full">
        {monster.imageUrl ? (
          <Image
            src={monster.imageUrl}
            alt={monster.name}
            fill
            className="object-cover"
          />
        ) : <div className="bg-muted w-full h-full"/>}
        <div className="absolute inset-x-0 bottom-0 bg-black/60 p-2 text-white">
          <h4 className="font-bold">{monster.name}</h4>
        </div>
        {!isAttackable && !isDefeated && (
           <div className="absolute inset-0 bg-black/70 flex items-center justify-center flex-col gap-2 text-primary-foreground">
             <EyeOff className="h-8 w-8" />
             <span className="text-sm font-bold">無法攻擊</span>
           </div>
        )}
      </div>
      <CardContent className="p-3 space-y-2 flex-grow">
        <div className="space-y-1">
          <div className="flex justify-between items-center text-xs font-mono">
            <span className='flex items-center gap-1'><Heart className="h-3 w-3 text-red-400" /> HP</span>
            <span>{monster.hp.toLocaleString()} / {(maxHp || 0).toLocaleString()}</span>
          </div>
          <Progress value={(monster.hp / (maxHp > 0 ? maxHp : 1)) * 100} className="h-2 bg-red-500/20 [&>div]:bg-red-500" />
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

        return () => {
            cancelAnimationFrame(animationFrameId);
        };
    }, [targetTime, onCooldownEnd]);

    if (remainingTime <= 0) {
        return null;
    }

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
  onSelectTarget,
  actionContext,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  monsters: Monster[];
  onSelectTarget: (monsterId: string) => void;
  actionContext: {type: string} | null;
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
          {monsters.map((monster) => (
            <Button
              key={monster.monsterId}
              variant="outline"
              className="w-full justify-between h-14"
              onClick={() => onSelectTarget(monster.monsterId)}
              disabled={monster.hp <= 0}
            >
              <span className="font-semibold">{monster.name}</span>
              <span className="text-muted-foreground text-sm font-mono">HP: {monster.hp} / {monster.originalHp}</span>
            </Button>
          ))}
          {monsters.length === 0 && <p className="text-muted-foreground text-center">沒有可選擇的目標。</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}


export default function BattlegroundPage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const database = useDatabase();
  const { toast } = useToast();
  
  const userDocRef = useMemoFirebase(() => (user ? doc(firestore, `users/${user.uid}`) : null), [user, firestore]);
  const { data: userData, isLoading: isUserDataLoading, mutate: mutateUser } = useDoc<User>(userDocRef);

  const [staticData, setStaticData] = useState<{items: Item[], skills: Skill[]} | null>(null);
  const [isStaticDataLoading, setIsStaticDataLoading] = useState(true);

  const [currentBattleId, setCurrentBattleId] = useState<string | null>(null);
  const [isBattleLoading, setIsBattleLoading] = useState(true);

  const battleDocRef = useMemoFirebase(() => 
    currentBattleId ? doc(firestore, 'combatEncounters', currentBattleId) : null
  , [currentBattleId, firestore]);

  const { data: currentBattle, mutate: mutateBattle } = useDoc<CombatEncounter>(battleDocRef);

  const refreshBattleData = useCallback(async () => {
    if (!firestore) return;
    setIsBattleLoading(true);
    const q = firestoreQuery(collection(firestore, 'combatEncounters'), orderBy('startTime', 'desc'), limit(1));
    const snapshot = await getDocs(q);
    const battle = snapshot.empty ? null : snapshot.docs[0];
    setCurrentBattleId(battle ? battle.id : null);
    setIsBattleLoading(false);
  }, [firestore]);

  useEffect(() => {
    refreshBattleData();
  }, [refreshBattleData]);

  const factionId = userData?.factionId;
  const raceId = userData?.raceId;

  useEffect(() => {
    async function fetchStaticData() {
        if (!factionId || !raceId) return;
        
        setIsStaticDataLoading(true);
        const { data, error } = await getGameData({ factionId, raceId });
        
        if (error) {
            toast({ variant: 'destructive', title: '錯誤', description: `無法載入遊戲資料: ${error}`});
        } else if (data) {
            setStaticData({ items: data.items, skills: data.skills });
        }
        setIsStaticDataLoading(false);
    }
    fetchStaticData();
  }, [factionId, raceId, toast]);

  const allItems = staticData?.items;
  const availableSkills = staticData?.skills;

  const [battleLogs, setBattleLogs] = useState<CombatLog[]>([]);
  const [logFilter, setLogFilter] = useState<'all' | 'self'>('all');

  const displayedLogs = useMemo(() => {
    if (logFilter === 'self') {
      return battleLogs.filter(log => log.userId === user?.uid);
    }
    return battleLogs;
  }, [battleLogs, logFilter, user?.uid]);

  useEffect(() => {
    if (!database || !currentBattle?.id) {
        setBattleLogs([]);
        return;
    }
    const logsQuery = query(ref(database, `battle_buffer/${currentBattle.id}`), orderByChild('timestamp'), limitToLast(100));

    const unsubscribe = onValue(logsQuery, (snapshot) => {
        const logsArray: CombatLog[] = [];
        snapshot.forEach((child) => {
            logsArray.push({ id: child.key!, ...child.val() } as CombatLog);
        });
        setBattleLogs(logsArray.reverse());
    });

    return () => off(logsQuery, 'value', unsubscribe);
  }, [database, currentBattle?.id]);

  const [actionContext, setActionContext] = useState<{type: string, skillId?: string, itemId?: string} | null>(null);
  const [isProcessingAction, setIsProcessingAction] = useState(false);
  const [confirmation, setConfirmation] = useState<{show: boolean, action: (() => void) | null}>({show: false, action: null});

  const [serverTimeOffset, setServerTimeOffset] = useState(0);
  const [isTimeSynced, setIsTimeSynced] = useState(false);
  
  const [isOnCooldown, setIsOnCooldown] = useState(false);
  const [showTargetDialog, setShowTargetDialog] = useState(false);
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [itemMenuOpen, setItemMenuOpen] = useState(false);
  
  const [previewEquippedItems, setPreviewEquippedItems] = useState<string[]>([]);

  useEffect(() => {
    if (userData?.equipment) {
      setPreviewEquippedItems(userData.equipment);
    } else {
      setPreviewEquippedItems([]);
    }
  }, [userData?.equipment]);


  useEffect(() => {
    getServerTime().then(serverTime => {
        setServerTimeOffset(serverTime - Date.now());
        setIsTimeSynced(true);
    });
  }, []);
  
  const cooldownTargetTime = useMemo(() => {
    if (!isTimeSynced || !userData?.lastBattleActionTime) return 0;

    const lastActionTime = userData.lastBattleActionTime.toDate().getTime();
    const serverEndTime = lastActionTime + (BATTLE_COOLDOWN_SECONDS * 1000);
    
    return serverEndTime - serverTimeOffset;
  }, [isTimeSynced, userData?.lastBattleActionTime, serverTimeOffset]);

  const handleCooldownEnd = useCallback(() => {
    setIsOnCooldown(false);
  }, []);

  useEffect(() => {
    if (isTimeSynced && cooldownTargetTime > Date.now()) {
      setIsOnCooldown(true);
    } else {
      setIsOnCooldown(false);
    }
  }, [cooldownTargetTime, isTimeSynced]);
  
  const participantData = useMemo(() => currentBattle?.participants?.[user?.uid ?? ''], [currentBattle, user]);
  
  const battleEndTime = useMemo(() => {
    if (!currentBattle) return null;
    if (currentBattle.status === 'active' && currentBattle.startTime) {
      const startTime = currentBattle.startTime.toDate();
      return new Date(startTime.getTime() + 24 * 60 * 60 * 1000);
    }
    return null;
  }, [currentBattle]);

  const isBattleTimeOver = battleEndTime ? new Date() > battleEndTime : false;
  
  const isBattleActive = currentBattle && !['ended', 'closed'].includes(currentBattle.status) && !isBattleTimeOver;
  
  const battleHP = isBattleActive ? participantData?.hp : undefined;
  const supportedFaction = isBattleActive ? participantData?.supportedFaction : undefined;
  const equippedItems = isBattleActive ? participantData?.equippedItems || [] : previewEquippedItems;
  const activeBuffs = isBattleActive ? participantData?.activeBuffs || [] : [];
  const skillCooldowns = isBattleActive ? participantData?.skillCooldowns || {} : {};
  
  const isWanderer = userData?.factionId === 'wanderer';
  const playerTargetFaction = isWanderer ? supportedFaction : userData?.factionId;
  const combatStatus = currentBattle?.status;
  const hasFallen = battleHP !== undefined && battleHP <= 0;
  

  const isUserInBattle = isBattleActive && participantData !== undefined;
  
  const handleToggleEquip = async (itemId: string) => {
    if (!isBattleActive) {
      if (!previewEquippedItems.includes(itemId) && previewEquippedItems.length >= 2) {
          toast({ variant: 'destructive', title: '裝備已滿', description: '最多只能裝備兩件物品。' });
          return;
      }

      setPreviewEquippedItems(prev => {
        if (prev.includes(itemId)) {
          return prev.filter(id => id !== itemId);
        }
        return [...prev, itemId];
      });
      return;
    }

    if (!user || !currentBattle || !firestore || !allItems || !userData || (isUserInBattle && userData.battleLock === currentBattle.id)) return;

    const itemBeingToggled = allItems.find(i => i.id === itemId);
    if (!itemBeingToggled) return;
    
    let newEquipped = [...equippedItems];
    if (!equippedItems.includes(itemId)) {
        if (newEquipped.length >= 2) {
            toast({ variant: 'destructive', title: '裝備已滿', description: '最多只能裝備兩件物品。' });
            return;
        }
        newEquipped.push(itemId);
    } else {
        newEquipped = newEquipped.filter(id => id !== itemId);
    }
    
    let newMaxHP = userData.attributes.hp;
    (newEquipped || []).forEach(id => {
        const item = allItems.find(i => i.id === id);
        if (item) {
            item.effects?.forEach(effect => {
                const attrEffect = effect as AttributeEffect;
                if(attrEffect.attribute === 'hp' && attrEffect.operator === '+') {
                    newMaxHP += Number(attrEffect.value);
                }
            });
        }
    });

    const newCurrentHP = newMaxHP;

    const updateData = {
        [`participants.${user.uid}.equippedItems`]: newEquipped,
        [`participants.${user.uid}.hp`]: newCurrentHP,
        [`participants.${user.uid}.roleName`]: userData.roleName,
        [`participants.${user.uid}.factionId`]: userData.factionId,
    };

    try {
        await updateDoc(battleDocRef!, updateData);
        mutateBattle();
    } catch (serverError: any) {
        const permissionError = new FirestorePermissionError({
            path: battleDocRef!.path,
            operation: 'update',
            requestResourceData: updateData,
        });
        errorEmitter.emit('permission-error', permissionError);
        toast({
            variant: 'destructive',
            title: '裝備切換失敗',
            description: '權限不足或發生網路錯誤。'
        });
    }
  }

  const { inventoryEquipment, inventoryConsumables } = useMemo(() => {
    if (!userData?.items || !allItems) return { inventoryEquipment: [], inventoryConsumables: new Map() };
    
    const inventoryMap = new Map<string, number>();
    userData.items.forEach(id => {
      inventoryMap.set(id, (inventoryMap.get(id) || 0) + 1);
    });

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
    if (!user || !currentBattle || isProcessingAction || hasFallen) return;

    setIsProcessingAction(true);
    try {
        const { success, error } = await performAttack({
            userId: user.uid,
            battleId: currentBattle.id,
            targetMonsterId: targetMonsterId,
            equippedItemIds: equippedItems,
            supportedFaction: supportedFaction || null
        });
        if (error) throw new Error(error);
        mutateUser();
        setIsOnCooldown(true);
    } catch (error: any) {
        toast({ variant: 'destructive', title: '攻擊失敗', description: error.message });
    } finally {
        setIsProcessingAction(false);
        setActionContext(null);
    }
  }

  const handleUseSkill = async (skill: Skill, targetMonsterId?: string) => {
    if (!user || !currentBattle || isProcessingAction || hasFallen || (skillCooldowns && skill.id in skillCooldowns && skillCooldowns[skill.id] > 0)) return;
    
    setIsProcessingAction(true);
    try {
      const result = await useSkill({
        userId: user.uid,
        battleId: currentBattle.id,
        skillId: skill.id,
        targetMonsterId,
      });
      if (result.error) throw new Error(result.error);
      toast({ title: '技能已使用', description: result.logMessage });
      mutateUser();
      setIsOnCooldown(true);
    } catch (error: any) {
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
    if (!user || !currentBattle || isProcessingAction || hasFallen) return;
    setIsProcessingAction(true);
    try {
      const result = await useBattleItem({
        userId: user.uid,
        battleId: currentBattle.id,
        itemId: item.id,
        targetMonsterId,
      });
      if (result.error) throw new Error(result.error);
      toast({ title: '道具已使用', description: result.logMessage });
      mutateUser();
      setIsOnCooldown(true);
    } catch (error: any) {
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
    if (userData?.battleLock || equippedItems.length >= 2) {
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
        case 'attack':
            executeAttack(monsterId);
            break;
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
      if (!isWanderer || combatStatus === 'ended' || supportedFaction || !user || !currentBattle || !firestore || !userData) return;
      
      const updateData = {
          [`participants.${user.uid}.supportedFaction`]: factionId,
          [`participants.${user.uid}.roleName`]: userData.roleName,
          [`participants.${user.uid}.factionId`]: userData.factionId,
      };

      try {
        await updateDoc(battleDocRef!, updateData);
        mutateBattle();
      } catch (serverError: any) {
        const permissionError = new FirestorePermissionError({
            path: battleDocRef!.path,
            operation: 'update',
            requestResourceData: updateData,
        });
        errorEmitter.emit('permission-error', permissionError);
        toast({
            variant: 'destructive',
            title: '支援陣營失敗',
            description: '權限不足或發生網路錯誤。'
        });
      }
  }
  
  const { yeluMonsters, associationMonsters, commonMonsters } = useMemo(() => {
    if (!currentBattle?.monsters) return { yeluMonsters: [], associationMonsters: [], commonMonsters: [] };
    return {
        yeluMonsters: currentBattle.monsters.filter(m => m.factionId === 'yelu'),
        associationMonsters: currentBattle.monsters.filter(m => m.factionId === 'association'),
        commonMonsters: currentBattle.monsters.filter(m => m.factionId === 'common'),
    }
  }, [currentBattle]);

   const attackableMonsters = useMemo(() => {
        if (!currentBattle || !playerTargetFaction) return [];
        const factionMonsters = playerTargetFaction === 'yelu' ? yeluMonsters : associationMonsters;
        return [...factionMonsters, ...commonMonsters].filter(m => m.hp > 0);
   }, [currentBattle, playerTargetFaction, yeluMonsters, associationMonsters, commonMonsters]);


  const isLoading = isUserLoading || isUserDataLoading || isStaticDataLoading || isBattleLoading;
  
  useEffect(() => {
    if (isLoading || !user || !userData || !firestore) return;

    const isBattleEffectivelyOver = !currentBattle || ['ended', 'closed'].includes(currentBattle.status) || isBattleTimeOver;

    if (isBattleEffectivelyOver && userData.battleLock) {
      console.log('Battle is over, but a lock exists. Clearing lock from client-side.');
      const userRef = doc(firestore, 'users', user.uid);
      updateDoc(userRef, {
        battleLock: deleteField()
      }).then(() => {
        mutateUser();
      }).catch(serverError => {
         const permissionError = new FirestorePermissionError({
            path: userRef.path,
            operation: 'update',
            requestResourceData: { battleLock: null }, 
        });
        errorEmitter.emit('permission-error', permissionError);
      });
    }
  }, [isLoading, user, userData, firestore, currentBattle, isBattleTimeOver, mutateUser]);

  if (isLoading) {
    return <div className="grid grid-cols-1 lg:grid-cols-3 gap-6"><Skeleton className="lg:col-span-2 h-screen"/><Skeleton className="lg:col-span-1 h-screen"/></div>
  }
  
  const defaultTab = userData?.factionId === 'association' ? 'association' : 'yelu';

  return (
    <>
      <AlertDialog open={confirmation.show} onOpenChange={(open) => !open && setConfirmation({show: false, action: null})}>
        <AlertDialogContent>
            <AlertDialogHeader>
                <AlertDialogTitle>確認行動？</AlertDialogTitle>
                <AlertDialogDescription>
                    尚未穿著兩件裝備，一旦按下攻擊或使用技能跟道具後，本次戰鬥中將無法再更換裝備。確認繼續嗎？
                </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
                <AlertDialogCancel onClick={() => setConfirmation({show: false, action: null})}>取消</AlertDialogCancel>
                <AlertDialogAction onClick={() => {
                    confirmation.action?.();
                    setConfirmation({show: false, action: null});
                }}>確認繼續</AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <TargetSelectionDialog
        isOpen={showTargetDialog}
        onOpenChange={setShowTargetDialog}
        monsters={attackableMonsters}
        onSelectTarget={handleTargetSelected}
        actionContext={actionContext}
      />

    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Battle Area */}
        <div className="lg:col-span-2 space-y-4">
         {isBattleActive ? (
            <>
              <Tabs defaultValue={defaultTab} className="w-full">
                <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="yelu">夜鷺戰場</TabsTrigger>
                    <TabsTrigger value="association">協會戰場</TabsTrigger>
                </TabsList>
                <TabsContent value="yelu" className="mt-4">
                    <div className="md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-4 flex gap-4 overflow-x-auto pb-4">
                      {[...yeluMonsters, ...commonMonsters].map((monster) => (
                          <MonsterCard 
                              key={monster.monsterId}
                              monster={monster}
                              isAttackable={playerTargetFaction === 'yelu'}
                          />
                      ))}
                    </div>
                </TabsContent>
                <TabsContent value="association" className="mt-4">
                    <div className="md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-4 flex gap-4 overflow-x-auto pb-4">
                       {[...associationMonsters, ...commonMonsters].map((monster) => (
                          <MonsterCard 
                              key={monster.monsterId}
                              monster={monster}
                              isAttackable={playerTargetFaction === 'association'}
                          />
                      ))}
                    </div>
                </TabsContent>
              </Tabs>


              {isWanderer && combatStatus !== 'ended' && !supportedFaction && (
                  <Card>
                      <CardHeader>
                          <CardTitle>流浪者支援選擇</CardTitle>
                          <CardDescription>選擇一個陣營進行支援。一旦選定，本次戰鬥中將無法更改。</CardDescription>
                      </CardHeader>
                      <CardContent className="flex gap-4">
                          <Button onClick={() => handleSupportFaction('yelu')} variant={'outline'} className="w-full">支援夜鷺</Button>
                          <Button onClick={() => handleSupportFaction('association')} variant={'outline'} className="w-full">支援協會</Button>
                      </CardContent>
                  </Card>
              )}
              
              <Card>
                <CardHeader><CardTitle>行動</CardTitle></CardHeader>
                <CardContent className="flex items-center gap-4">
                    <Button size="lg" onClick={() => handleActionAttempt(() => { setActionContext({ type: 'attack' }); setShowTargetDialog(true); })} disabled={combatStatus !== 'active' || hasFallen || isOnCooldown || isProcessingAction || isBattleTimeOver}>
                        {isProcessingAction && actionContext?.type === 'attack' ? '處理中...' : '攻擊'}
                    </Button>
                    <DropdownMenu open={skillMenuOpen} onOpenChange={setSkillMenuOpen}>
                        <DropdownMenuTrigger asChild>
                            <Button size="lg" variant="outline" disabled={combatStatus !== 'active' || hasFallen || isOnCooldown || isProcessingAction || isBattleTimeOver}>技能</Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                            <DropdownMenuLabel>選擇技能</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {availableSkills && availableSkills.length > 0 ? availableSkills.map(skill => {
                                const cooldownTurns = skillCooldowns[skill.id] || 0;
                                const isCoolingDown = cooldownTurns > 0;
                                return (
                                    <TooltipProvider key={skill.id}><Tooltip><TooltipTrigger asChild>
                                        <DropdownMenuItem 
                                            onSelect={() => handleSkillClick(skill)}
                                            disabled={isCoolingDown || hasFallen || isOnCooldown || isProcessingAction || combatStatus !== 'active' || isBattleTimeOver}
                                            className="justify-between"
                                        >
                                            <span>{skill.name}</span>
                                            <span className="text-xs text-muted-foreground">
                                                {isCoolingDown ? `冷卻中 (${cooldownTurns} 回合)` : `CD: ${skill.cooldown} 回合`}
                                            </span>
                                        </DropdownMenuItem>
                                    </TooltipTrigger><TooltipContent side="right" className="max-w-xs">
                                        <p className="font-bold">{skill.name}</p>
                                        <p className="text-xs text-muted-foreground mb-2">{skill.description}</p>
                                        <div className="border-t pt-2 mt-2">
                                            {skill.effects.map((effect, i) => (
                                                <p key={i} className="text-xs">{formatEffect(effect)}</p>
                                            ))}
                                        </div>
                                    </TooltipContent></Tooltip></TooltipProvider>
                                )
                            }) : <DropdownMenuItem disabled>沒有可用的技能。</DropdownMenuItem>}
                        </DropdownMenuContent>
                    </DropdownMenu>
                     <DropdownMenu open={itemMenuOpen} onOpenChange={setItemMenuOpen}>
                        <DropdownMenuTrigger asChild>
                            <Button size="lg" variant="outline" disabled={combatStatus !== 'active' || hasFallen || isOnCooldown || isProcessingAction || isBattleTimeOver}>道具</Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                            <DropdownMenuLabel>選擇戰鬥道具</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {[...inventoryConsumables.values()].length > 0 ? [...inventoryConsumables.values()].map(({ item, count }) => (
                                <TooltipProvider key={item.id}><Tooltip><TooltipTrigger asChild>
                                    <DropdownMenuItem 
                                        onSelect={() => handleItemClick(item)}
                                        disabled={hasFallen || isOnCooldown || isProcessingAction || combatStatus !== 'active' || isBattleTimeOver}
                                        className="justify-between"
                                    >
                                        <span>{item.name}</span>
                                        <span className="text-xs text-muted-foreground font-mono">x{count}</span>
                                    </DropdownMenuItem>
                                </TooltipTrigger><TooltipContent side="left" className="max-w-xs">
                                        <p className="font-bold">{item.name}</p>
                                        <p className="text-xs text-muted-foreground mb-2">{item.description}</p>
                                        <div className="border-t pt-2 mt-2">
                                        {item.effects.map((effect, i) => (
                                            <p key={i} className="text-xs">{formatEffect(effect)}</p>
                                        ))}
                                    </div>
                                </TooltipContent></Tooltip></TooltipProvider>
                            )) : <DropdownMenuItem disabled>沒有可用的戰鬥道具。</DropdownMenuItem>}
                        </DropdownMenuContent>
                    </DropdownMenu>
                    <ActionCooldown targetTime={cooldownTargetTime} onCooldownEnd={handleCooldownEnd} />
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle>共鬥紀錄</CardTitle>
                    <Tabs defaultValue="all" value={logFilter} onValueChange={(value) => setLogFilter(value as 'all' | 'self')} className="w-[200px]">
                      <TabsList className="grid w-full grid-cols-2">
                        <TabsTrigger value="all">全部</TabsTrigger>
                        <TabsTrigger value="self">只看自己</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  </CardHeader>
                  <CardContent>
                      <ScrollArea className="h-64">
                          <div className="space-y-3 text-sm font-mono pr-4">
                              {displayedLogs && displayedLogs.length > 0 ? displayedLogs.map(log => (
                                  <p key={log.id} className={cn(log.userId === user?.uid && "text-amber-300")}>
                                      <span className="text-muted-foreground/80 mr-2">[{new Date(log.timestamp).toLocaleTimeString()}]</span>
                                      <span>{log.logData}</span>
                                  </p>
                              )) : <p className="text-muted-foreground text-center">戰鬥尚未開始...</p>}
                              {hasFallen && <p className="text-red-500 font-bold">[{new Date().toLocaleTimeString()}] 您的HP已歸零，無法繼續行動。</p>}
                          </div>
                      </ScrollArea>
                  </CardContent>
              </Card>
            </>
          ) : (
             <Card className="flex flex-col items-center justify-center min-h-[60vh]">
                <CardHeader className="text-center">
                  <CardTitle className="font-headline text-2xl">共鬥尚未開放</CardTitle>
                  <CardDescription>請等待管理員開啟下一場戰鬥。</CardDescription>
                </CardHeader>
              </Card>
          )}
        </div>

        {/* Right Column: Player Status & Resources */}
        <div className="lg:col-span-1 space-y-6">
            <BattleTimer battle={currentBattle} onRefresh={refreshBattleData} />
            
            <PlayerStatus 
                userData={userData} 
                battleHP={isBattleActive ? battleHP : undefined}
                equippedItems={equippedItems}
                activeBuffs={activeBuffs} 
                allItems={allItems} 
            />
            
            <Tabs defaultValue="equipment" className="w-full">
                <TabsList className="grid w-full grid-cols-3">
                    <TabsTrigger value="equipment">裝備</TabsTrigger>
                    <TabsTrigger value="items">道具</TabsTrigger>
                    <TabsTrigger value="skills">技能</TabsTrigger>
                </TabsList>
                <TabsContent value="equipment" className="mt-4">
                     <Card>
                        <CardHeader>
                            <CardTitle className='text-base'>裝備欄</CardTitle>
                            <CardDescription className='text-xs'>點擊以裝備或卸下，最多兩件。</CardDescription>
                        </CardHeader>
                        <CardContent className="p-4 space-y-2">
                             <TooltipProvider>
                                {inventoryEquipment.length > 0 ? inventoryEquipment.map(item => (
                                    <Tooltip key={item.id} delayDuration={100}>
                                        <TooltipTrigger asChild>
                                            <div 
                                                className={cn('flex items-center justify-between p-2 border rounded-md cursor-pointer transition-colors', equippedItems.includes(item.id) ? 'bg-primary/20 border-primary' : 'hover:bg-muted', (isBattleActive && userData?.battleLock === currentBattle?.id) && 'cursor-not-allowed opacity-60')}
                                                onClick={() => handleToggleEquip(item.id)}
                                            >
                                                <div className="flex items-center gap-2">
                                                    {item.imageUrl && <Image src={item.imageUrl} alt={item.name} width={32} height={32} className="rounded-sm object-cover"/>}
                                                    <span>{item.name}</span>
                                                </div>
                                                {equippedItems.includes(item.id) && <CheckCircle2 className="h-5 w-5 text-primary" />}
                                            </div>
                                        </TooltipTrigger>
                                        <TooltipContent side="left">
                                            <p className="font-bold">{item.name}</p>
                                            <p className="text-xs text-muted-foreground">{item.description}</p>
                                            <div className="mt-2 text-xs">
                                                {item.effects?.map((effect, i) => <div key={i}>{formatEffect(effect)}</div>)}
                                            </div>
                                        </TooltipContent>
                                    </Tooltip>
                                )) : <p className="text-muted-foreground text-sm text-center py-4">沒有可裝備的物品。</p>}
                             </TooltipProvider>
                        </CardContent>
                    </Card>
                </TabsContent>
                 <TabsContent value="items" className="mt-4">
                     <Card><CardContent className="p-4 space-y-2">
                        {isStaticDataLoading ? <Skeleton className="h-20 w-full" /> : inventoryConsumables.size > 0 ? Array.from(inventoryConsumables.values()).map(({ item, count }) => (
                             <TooltipProvider key={item.id}><Tooltip>
                                <TooltipTrigger asChild>
                                    <div className="flex items-center justify-between p-2 border rounded-md">
                                        <div className="flex items-center gap-2">
                                            {item.imageUrl && <Image src={item.imageUrl} alt={item.name} width={32} height={32} className="rounded-sm object-cover"/>}
                                            <span>{item.name}</span>
                                        </div>
                                         <span className="text-sm text-muted-foreground font-mono">x{count}</span>
                                    </div>
                                </TooltipTrigger>
                                <TooltipContent side="left" className="max-w-xs">
                                     <p className="font-bold">{item.name}</p>
                                     <p className="text-xs text-muted-foreground mb-2">{item.description}</p>
                                     <div className="border-t pt-2 mt-2">
                                        {item.effects.map((effect, i) => (
                                            <p key={i} className="text-xs">{formatEffect(effect)}</p>
                                        ))}
                                    </div>
                                </TooltipContent>
                            </Tooltip></TooltipProvider>
                        )) : <p className="text-muted-foreground text-sm text-center py-4">沒有可用的戰鬥道具。</p>}
                     </CardContent></Card>
                </TabsContent>
                 <TabsContent value="skills" className="mt-4">
                     <Card>
                        <CardHeader>
                            <CardTitle className='text-base'>技能列表</CardTitle>
                        </CardHeader>
                        <CardContent className="p-4 space-y-2">
                             {isStaticDataLoading ? <Skeleton className="h-20 w-full" /> : availableSkills && availableSkills.length > 0 ? availableSkills.map(skill => {
                                    const cooldownTurns = skillCooldowns[skill.id] || 0;
                                    const isCoolingDown = cooldownTurns > 0;
                                    return (
                                        <TooltipProvider key={skill.id}><Tooltip>
                                            <TooltipTrigger asChild>
                                                <div className="flex items-center justify-between p-2 border rounded-md">
                                                    <span>{skill.name}</span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {isCoolingDown ? `冷卻中 (${cooldownTurns} 回合)` : `CD: ${skill.cooldown} 回合`}
                                                    </span>
                                                </div>
                                            </TooltipTrigger>
                                            <TooltipContent side="left" className="max-w-xs">
                                                <p className="font-bold">{skill.name}</p>
                                                <p className="text-xs text-muted-foreground mb-2">{skill.description}</p>
                                                <div className="border-t pt-2 mt-2">
                                                    {skill.effects.map((effect, i) => (
                                                        <p key={i} className="text-xs">{formatEffect(effect)}</p>
                                                    ))}
                                                </div>
                                            </TooltipContent>
                                        </Tooltip></TooltipProvider>
                                    )
                                }) : <p className="text-muted-foreground text-sm text-center py-4">沒有可用的技能。</p>}
                        </CardContent>
                     </Card>
                </TabsContent>
            </Tabs>
        </div>
    </div>
    </>
  );
}
