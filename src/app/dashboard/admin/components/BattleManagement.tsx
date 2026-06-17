
'use client';
import { useState, useMemo, useEffect, useCallback } from 'react';
import { useToast } from '@/hooks/use-toast';
import { FACTIONS } from '@/lib/game-data';
import type { CombatEncounter, CombatLog, EndOfBattleRewards, Item, Monster, Title } from '@/lib/types';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { createBattle, startBattle, endBattle, addMonstersToBattle, removeDefeatedMonsters } from '@/app/actions/manage-battle';
import { getBattleLogs } from '@/app/actions/get-battle-logs';
import { awardBattleDamageRewards } from '@/app/actions/award-battle-damage-rewards';
import { archiveAndProcessBattleLogs } from '@/app/actions/archive-battle-logs';
import { getCombatEncountersPaginated } from '@/app/actions/get-admin-data-paginated';
import { useStorage } from '@/firebase';
import { ref, uploadBytes, getDownloadURL, listAll } from 'firebase/storage';
import { cn } from '@/lib/utils';
import { History, Plus, X, BarChart, Archive, Award, Trophy, Loader2, Image as ImageIcon, Upload, Link as LinkIcon, Monitor } from 'lucide-react';
import Image from 'next/image';
import RtdbBattleMonitor from '@/components/admin/RtdbBattleMonitor';

// --- 子元件: 戰鬥紀錄檢視器 (保持不變) ---
function BattleLogViewer({ battleId, battleName }: { battleId: string, battleName: string }) {
    const [logs, setLogs] = useState<CombatLog[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    
    // 分頁狀態
    const [lastDocId, setLastDocId] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(true);

    // 載入 Log 的函式 (可以是初始載入，也可以是載入更多)
    const fetchLogs = useCallback(async (isInitial = false) => {
        if (!battleId) return;
        setIsLoading(true);
        setError(null);

        try {
            // 如果是初始載入，游標傳入 null；否則傳入目前的 lastDocId
            const cursor = isInitial ? null : lastDocId;
            const result = await getBattleLogs(battleId, 50, cursor);

            if (result.error) {
                setError(result.error);
            } else {
                setLogs(prev => {
                    // 如果是初始載入，直接替換；如果是載入更多，則附加在後面
                    return isInitial ? result.logs : [...prev, ...result.logs];
                });
                
                // 更新游標與是否還有更多
                setLastDocId(result.lastDocId || null);
                setHasMore(!!result.lastDocId);
            }
        } catch (err: any) {
            setError(err?.message || "載入失敗");
        } finally {
            setIsLoading(false);
        }
    }, [battleId, lastDocId]);

    // 當 battleId 改變（打開對話框）時，執行初始載入
    useEffect(() => {
        setLogs([]);
        setLastDocId(null);
        setHasMore(true);
        if (battleId) {
            fetchLogs(true);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [battleId]); // 只在 battleId 改變時觸發初始載入

    return (
        <DialogContent className="max-w-4xl max-h-[80vh] flex flex-col">
            <DialogHeader>
                <DialogTitle>戰鬥紀錄: {battleName}</DialogTitle>
                <DialogDescription>
                    {logs.length > 0 ? `目前顯示 ${logs.length} 筆紀錄` : '載入中...'}
                </DialogDescription>
            </DialogHeader>

            <div className="flex-1 overflow-auto p-4 border rounded-md bg-slate-950 text-slate-100 font-mono text-sm space-y-2">
                {error && <div className="text-red-500 p-2 text-center">{error}</div>}
                
                {logs.length === 0 && !isLoading && !error && (
                    <div className="text-center text-gray-500 mt-10">尚無紀錄</div>
                )}

                {logs.map((log) => (
                    <div key={log.id} className="border-b border-gray-800 pb-1 mb-1 last:border-0">
                        <span className="text-gray-500 mr-2">
                            [{new Date(log.originalTimestamp || log.timestamp).toLocaleTimeString()}]
                        </span>
                        <span className={cn(
                            log.userFaction === 'yelu' ? 'text-red-400' : 
                            log.userFaction === 'association' ? 'text-blue-400' :
                            'text-lime-400'
                        )}>
                        </span>
                        <span className="ml-2 text-gray-300">{log.logData}</span>
                    </div>
                ))}

                {/* 載入更多按鈕區塊 */}
                <div className="pt-4 flex justify-center">
                    {isLoading ? (
                        <div className="flex items-center gap-2 text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" /> 載入中...
                        </div>
                    ) : hasMore ? (
                        <Button 
                            variant="secondary" 
                            size="sm" 
                            onClick={() => fetchLogs(false)} // 傳入 false 代表載入下一頁
                        >
                            載入更多紀錄
                        </Button>
                    ) : logs.length > 0 ? (
                        <span className="text-xs text-gray-600">-- 已顯示全部紀錄 --</span>
                    ) : null}
                </div>
            </div>
        </DialogContent>
    );
}

// --- 子元件: 傷害獎勵結算 (保持不變) ---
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
                topYeluPlayerReward: { enabled: false, honorPoints: 0, currency: 0 }, 
                topAssociationPlayerReward: { enabled: false, honorPoints: 0, currency: 0 },
                topWandererPlayerReward: { enabled: false, honorPoints: 0, currency: 0 },
            });
            if (result.error) throw new Error(result.error);
            
            const stats = result.damageStats || [];
            setDamageStats(stats);
            
            if (stats.length === 0) {
                 toast({ variant: 'default', title: '無傷害紀錄', description: '此戰場沒有玩家造成傷害的紀錄。' });
            } else {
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
                                     <div className="space-y-2"><Label>榮譽點</Label><Input type="number" value={state.honorPoints} onChange={e => setter(s => ({...s, honorPoints: parseInt(e.target.value) || 0}))} /></div>
                                    <div className="space-y-2"><Label>貨幣</Label><Input type="number" value={state.currency} onChange={e => setter(s => ({...s, currency: parseInt(e.target.value) || 0}))} /></div>
                                    <div className="space-y-2"><Label>獎勵道具</Label><Select value={state.itemId || 'none'} onValueChange={(v) => setter(s => ({...s, itemId: v === 'none' ? undefined : v}))}><SelectTrigger><SelectValue placeholder="無"/></SelectTrigger><SelectContent><SelectItem value="none">無</SelectItem>{allItems.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent></Select></div>
                                    <div className="space-y-2"><Label>獎勵稱號</Label><Select value={state.titleId || 'none'} onValueChange={(v) => setter(s => ({...s, titleId: v === 'none' ? undefined : v}))}><SelectTrigger><SelectValue placeholder="無"/></SelectTrigger><SelectContent><SelectItem value="none">無</SelectItem>{allTitles.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select></div>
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

// --- 主元件: BattleManagement ---
export default function BattleManagement({ allItems, allTitles }: { allItems: Item[], allTitles: Title[] }) {
    const { toast } = useToast();
    const storage = useStorage();
    const [battleName, setBattleName] = useState('');
    
    // 災獸列表 State
    const [yeluMonsters, setYeluMonsters] = useState<Partial<Monster>[]>([]);
    const [associationMonsters, setAssociationMonsters] = useState<Partial<Monster>[]>([]);
    const [commonMonsters, setCommonMonsters] = useState<Partial<Monster>[]>([]);
    
    const [rewards, setRewards] = useState<EndOfBattleRewards>({ honorPoints: 0, currency: 0, logMessage: '' });
    const [isActionLoading, setIsActionLoading] = useState(false);
    const [allCombatEncounters, setAllCombatEncounters] = useState<CombatEncounter[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [lastEncounterId, setLastEncounterId] = useState<string | null>(null);

    // ✨ 圖庫 State
    const [galleryImages, setGalleryImages] = useState<string[]>([]);
    const [isGalleryLoading, setIsGalleryLoading] = useState(false);

    // --- 增援災獸 (已開戰後) 的 State ---
    const [newMonster, setNewMonster] = useState<Partial<Omit<Monster, 'monsterId' | 'originalHp'>> & { quantity: number }>({ name: '', factionId: 'yelu', hp: 1000, atk: '10+1d6', imageUrl: '', quantity: 1 });
    const [newMonsterImageFile, setNewMonsterImageFile] = useState<File | null>(null);
    const [newMonsterImageSource, setNewMonsterImageSource] = useState<'gallery' | 'url' | 'upload'>('gallery');
    const [isAddingMonster, setIsAddingMonster] = useState(false);
    
    // --- 批量新增災獸 (開戰前) 的 State ---
    const [isBatchAddOpen, setIsBatchAddOpen] = useState(false);
    const [batchAddFaction, setBatchAddFaction] = useState<'yelu' | 'association' | 'common' | null>(null);
    const [batchMonsterData, setBatchMonsterData] = useState({ 
        name: '', 
        hp: 1000, 
        atk: '10+1d6', 
        imageUrl: '', 
        quantity: 1 
    });
    const [batchImageFile, setBatchImageFile] = useState<File | null>(null);
    const [batchImageSource, setBatchImageSource] = useState<'gallery' | 'url' | 'upload'>('gallery');
    const [isBatchProcessing, setIsBatchProcessing] = useState(false);

    const [isArchiving, setIsArchiving] = useState(false);
    
    const currentBattle = useMemo(() => allCombatEncounters?.[0] && allCombatEncounters[0].status !== 'closed' ? allCombatEncounters[0] : null, [allCombatEncounters]);

    // ✨ 抓取圖庫圖片
    const fetchGalleryImages = useCallback(async () => {
        if (!storage) return;
        setIsGalleryLoading(true);
        try {
            const listRef = ref(storage, 'monsters/gallery');
            const res = await listAll(listRef);
            const urlPromises = res.items.map((itemRef) => getDownloadURL(itemRef));
            const urls = await Promise.all(urlPromises);
            setGalleryImages(urls);
        } catch (error) {
            console.error("Failed to fetch gallery:", error);
        } finally {
            setIsGalleryLoading(false);
        }
    }, [storage]);

    const fetchEncounters = useCallback(async (overrideLastId: string | null = null) => {
        const isLoadMore = !!overrideLastId;

        if (!isLoadMore) {
            setIsLoading(true);
            setAllCombatEncounters([]);
            setLastEncounterId(null);
        } else {
            setIsLoadingMore(true);
        }
    
        try {
            const result = await getCombatEncountersPaginated({ 
                lastVisibleId: overrideLastId 
            });
    
            if (result.error) throw new Error(result.error);
            
            setAllCombatEncounters(prev => isLoadMore ? [...prev, ...result.encounters] : result.encounters);
            setLastEncounterId(result.lastDocId);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '讀取共鬥歷史失敗', description: e.message });
        } finally {
            setIsLoading(false);
            setIsLoadingMore(false);
        }
    }, [toast]);

    useEffect(() => {
        fetchEncounters(null);
    }, [fetchEncounters]);

    // ✨ 抽象化的圖片選擇器 UI (重複使用於 LiveAdd 和 BatchAdd)
    const renderImageSelector = (
        sourceState: 'gallery' | 'url' | 'upload',
        setSourceState: (v: 'gallery' | 'url' | 'upload') => void,
        imageUrlState: string,
        setImageUrlState: (v: string) => void,
        setFileState: (f: File | null) => void
    ) => (
        <Tabs value={sourceState} onValueChange={(v) => setSourceState(v as any)} className="w-full">
            <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="gallery"><ImageIcon className="h-4 w-4 mr-2"/>圖庫</TabsTrigger>
                <TabsTrigger value="upload"><Upload className="h-4 w-4 mr-2"/>上傳</TabsTrigger>
                <TabsTrigger value="url"><LinkIcon className="h-4 w-4 mr-2"/>網址</TabsTrigger>
            </TabsList>
            
            <TabsContent value="gallery" className="mt-2">
                <ScrollArea className="h-[200px] border rounded-md p-2 bg-muted/20">
                    {isGalleryLoading ? <div className="flex justify-center p-4"><Loader2 className="animate-spin"/></div> : (
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                            {galleryImages.map((url, idx) => (
                                <div 
                                    key={idx} 
                                    className={cn(
                                        "relative aspect-square cursor-pointer rounded-md overflow-hidden border-4 hover:opacity-80 transition-all",
                                        imageUrlState === url ? "border-primary" : "border-transparent"
                                    )}
                                    onClick={() => setImageUrlState(url)}
                                >
                                    <Image src={url} alt="gallery" fill className="object-cover" sizes="100px"/>
                                </div>
                            ))}
                            {galleryImages.length === 0 && <p className="col-span-full text-center text-xs text-muted-foreground py-8">圖庫是空的<br/>上傳一張新圖片就會出現在這裡</p>}
                        </div>
                    )}
                </ScrollArea>
            </TabsContent>

            <TabsContent value="upload" className="mt-2 space-y-2">
                <div className="border-2 border-dashed rounded-md p-6 flex flex-col items-center justify-center text-muted-foreground hover:bg-muted/50 transition-colors">
                    <Input type="file" accept="image/*" className="cursor-pointer" onChange={e => setFileState(e.target.files?.[0] || null)} />
                    <p className="text-xs mt-2">上傳後的圖片將自動儲存至圖庫</p>
                </div>
            </TabsContent>

            <TabsContent value="url" className="mt-2">
                <Input placeholder="https://..." value={imageUrlState} onChange={e => setImageUrlState(e.target.value)}/>
            </TabsContent>
        </Tabs>
    );

    // 打開批量新增 Dialog
    const openBatchAddDialog = (faction: 'yelu' | 'association' | 'common') => {
        setBatchAddFaction(faction);
        setBatchMonsterData({ name: '', hp: 1000, atk: '10+1d6', imageUrl: '', quantity: 1 });
        setBatchImageFile(null);
        setBatchImageSource('gallery');
        if (galleryImages.length === 0) fetchGalleryImages();
        setIsBatchAddOpen(true);
    };

    // 確認批量新增
    const handleConfirmBatchAdd = async () => {
        if (!batchAddFaction || !batchMonsterData.name) {
            toast({ variant: 'destructive', title: '錯誤', description: '請輸入災獸名稱' });
            return;
        }

        setIsBatchProcessing(true);
        let finalImageUrl = batchMonsterData.imageUrl || '';

        // 處理圖片上傳
        if (batchImageSource === 'upload' && batchImageFile) {
            try {
                // 上傳至 gallery 資料夾
                const filePath = `monsters/gallery/${Date.now()}_${batchImageFile.name}`;
                const fileRef = ref(storage, filePath);
                await uploadBytes(fileRef, batchImageFile);
                finalImageUrl = await getDownloadURL(fileRef);
                setGalleryImages(prev => [finalImageUrl, ...prev]);
            } catch (error: any) {
                toast({ variant: 'destructive', title: '圖片上傳失敗', description: error.message });
                setIsBatchProcessing(false);
                return;
            }
        }

        const quantity = Math.max(1, batchMonsterData.quantity);
        const newMonsters: Partial<Monster>[] = [];

        for (let i = 0; i < quantity; i++) {
            newMonsters.push({
                name: `${batchMonsterData.name}${quantity > 1 ? ` #${i + 1}` : ''}`,
                factionId: batchAddFaction,
                hp: batchMonsterData.hp,
                atk: batchMonsterData.atk,
                imageUrl: finalImageUrl,
            });
        }

        if (batchAddFaction === 'yelu') setYeluMonsters(prev => [...prev, ...newMonsters]);
        else if (batchAddFaction === 'association') setAssociationMonsters(prev => [...prev, ...newMonsters]);
        else setCommonMonsters(prev => [...prev, ...newMonsters]);

        setIsBatchAddOpen(false);
        setIsBatchProcessing(false);
        toast({ title: '已新增', description: `已加入 ${quantity} 隻 ${batchMonsterData.name} 到列表。` });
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
    
    // --- 戰場中增援 (Live Add) ---
    const handleAddMonster = async () => {
        if (!currentBattle || !newMonster.name) {
             toast({ variant: 'destructive', title: '錯誤', description: '請填寫災獸名稱。' });
            return;
        }
        setIsAddingMonster(true);

        let finalImageUrl = newMonster.imageUrl || '';
         if (newMonsterImageSource === 'upload' && newMonsterImageFile) {
            try {
                // 上傳至 gallery
                const filePath = `monsters/gallery/${Date.now()}_${newMonsterImageFile.name}`;
                const fileRef = ref(storage, filePath);
                await uploadBytes(fileRef, newMonsterImageFile);
                finalImageUrl = await getDownloadURL(fileRef);
                setGalleryImages(prev => [finalImageUrl, ...prev]);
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
                    <Button variant="outline" size="sm" onClick={() => openBatchAddDialog(faction)}><Plus className="h-4 w-4 mr-2" />新增</Button>
                </CardHeader>
                <CardContent className="space-y-4">
                    <ScrollArea className="h-[400px] pr-4">
                        <div className="space-y-4">
                            {monsters.map((monster, index) => (
                                <div key={index} className="p-4 border rounded-md space-y-3 relative bg-card/50">
                                    <Button variant="ghost" size="icon" className="absolute top-1 right-1 h-7 w-7 text-muted-foreground" onClick={() => removeMonsterFromList(setter, index)}><X className="h-4 w-4"/></Button>
                                    <div className="space-y-1">
                                        <Label>災獸名稱</Label>
                                        <Input value={monster.name} onChange={(e) => updateMonsterList(setter, index, 'name', e.target.value)} />
                                    </div>
                                    <div className="space-y-1">
                                        <Label>圖片</Label>
                                         <div className="flex items-center gap-2">
                                            {monster.imageUrl && <div className="relative w-10 h-10 rounded overflow-hidden shrink-0"><Image src={monster.imageUrl} alt="img" fill className="object-cover"/></div>}
                                            <Input value={monster.imageUrl} onChange={(e) => updateMonsterList(setter, index, 'imageUrl', e.target.value)} className="text-xs" />
                                        </div>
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
                        </div>
                    </ScrollArea>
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
                             <ScrollArea className="h-[200px] border rounded-md p-2">
                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                    {currentBattle.monsters.map((monster, i) => (
                                        <div key={monster.monsterId} className="flex justify-between items-center text-sm p-2 border rounded-md">
                                            <span>{monster.name} ({monster.factionId})</span>
                                            <span className="font-mono text-muted-foreground">HP: {monster.hp} / ATK: {monster.atk}</span>
                                        </div>
                                    ))}
                                </div>
                             </ScrollArea>
                        </div>
                        <Button 
                            variant="outline" 
                            className="mr-2"
                            onClick={async () => {
                                setIsActionLoading(true);
                                try {
                                    const result = await removeDefeatedMonsters(currentBattle.id);
                                    if (result.error) throw new Error(result.error);
                                    if (result.removedCount === 0) {
                                        toast({ title: '提示', description: '目前沒有已消滅的災獸。' });
                                    } else {
                                        toast({ title: '成功', description: `已清除 ${result.removedCount} 隻已消滅的災獸。` });
                                    }
                                    await fetchEncounters();
                                } catch (e: any) {
                                    toast({ variant: 'destructive', title: '清除失敗', description: e.message });
                                } finally {
                                    setIsActionLoading(false);
                                }
                            }} 
                            disabled={isActionLoading}
                        >
                            <X className="h-4 w-4 mr-2"/>清除已消滅災獸
                        </Button>
                         {/* Live Add Dialog */}
                         <Dialog onOpenChange={(open) => { if (open && galleryImages.length === 0) fetchGalleryImages(); }}>
                            <DialogTrigger asChild>
                                <Button variant="outline"><Plus className="h-4 w-4 mr-2"/>增援災獸</Button>
                            </DialogTrigger>
                            <DialogContent>
                                <DialogHeader><DialogTitle>新增災獸至目前戰場</DialogTitle></DialogHeader>
                                <div className="space-y-4 py-4 max-h-[60vh] overflow-y-auto pr-2">
                                    <div className="space-y-2"><Label>災獸名稱</Label><Input value={newMonster.name} onChange={e => setNewMonster({...newMonster, name: e.target.value})}/></div>
                                    <div className="space-y-2"><Label>數量</Label><Input type="number" value={newMonster.quantity} onChange={e => setNewMonster({...newMonster, quantity: parseInt(e.target.value) || 1})}/></div>
                                    
                                    <div className="space-y-2">
                                        <Label>圖片</Label>
                                        {/* 重用圖片選擇器 */}
                                        {renderImageSelector(
                                            newMonsterImageSource, setNewMonsterImageSource,
                                            newMonster.imageUrl || '', 
                                            (url) => setNewMonster(prev => ({...prev, imageUrl: url})),
                                            setNewMonsterImageFile
                                        )}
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
                         <Dialog>
                            <DialogTrigger asChild>
                                <Button variant="secondary"><Monitor className="h-4 w-4 mr-2"/>即時監控</Button>
                            </DialogTrigger>
                            <DialogContent className="max-w-4xl">
                                <DialogHeader>
                                    <DialogTitle>即時戰場監控: {currentBattle.name}</DialogTitle>
                                    <DialogDescription>
                                        此面板顯示 Realtime Database 中的即時戰鬥數據。
                                    </DialogDescription>
                                </DialogHeader>
                                <RtdbBattleMonitor battleId={currentBattle.id} />
                            </DialogContent>
                        </Dialog>
                  </CardFooter>
              </Card>
            )}

            {/* 開啟新戰場區塊 */}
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
                               <div className="space-y-2"><Label>榮譽點</Label><Input type="number" value={rewards.honorPoints} onChange={e => setRewards(r => ({ ...r, honorPoints: parseInt(e.target.value) || 0}))} /></div>
                               <div className="space-y-2"><Label>貨幣</Label><Input type="number" value={rewards.currency} onChange={e => setRewards(r => ({ ...r, currency: parseInt(e.target.value) || 0}))} /></div>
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

            {/* ✨ 批量新增 Dialog (整合版) */}
            <Dialog open={isBatchAddOpen} onOpenChange={setIsBatchAddOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>批量新增: {batchAddFaction && FACTIONS[batchAddFaction]?.name}</DialogTitle>
                        <DialogDescription>設定一組災獸並加入列表。上傳的圖片會自動儲存至圖庫。</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2"><Label>災獸名稱</Label><Input value={batchMonsterData.name} onChange={e => setBatchMonsterData({...batchMonsterData, name: e.target.value})} placeholder="例如：小型災獸"/></div>
                        <div className="space-y-2"><Label>生成數量</Label><Input type="number" min={1} value={batchMonsterData.quantity} onChange={e => setBatchMonsterData({...batchMonsterData, quantity: parseInt(e.target.value) || 1})}/></div>
                        
                        {/* 重用圖片選擇器 */}
                        <div className="space-y-2">
                            <Label>圖片來源</Label>
                            {renderImageSelector(
                                batchImageSource, setBatchImageSource,
                                batchMonsterData.imageUrl, 
                                (url) => setBatchMonsterData(prev => ({...prev, imageUrl: url})),
                                setBatchImageFile
                            )}
                        </div>

                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2"><Label>HP</Label><Input type="number" value={batchMonsterData.hp} onChange={e => setBatchMonsterData({...batchMonsterData, hp: parseInt(e.target.value) || 0})}/></div>
                            <div className="space-y-2"><Label>ATK</Label><Input value={batchMonsterData.atk} onChange={e => setBatchMonsterData({...batchMonsterData, atk: e.target.value})}/></div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="ghost" onClick={() => setIsBatchAddOpen(false)}>取消</Button>
                        <Button onClick={handleConfirmBatchAdd} disabled={isBatchProcessing}>{isBatchProcessing ? '處理中...' : '確認新增'}</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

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
                        <Button onClick={() => fetchEncounters(lastEncounterId)} disabled={isLoadingMore}>
                            {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}
