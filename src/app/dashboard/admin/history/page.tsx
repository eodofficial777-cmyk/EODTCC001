'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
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
import { Skeleton } from '@/components/ui/skeleton';
import { RefreshCw, Trophy, Database, Wrench, UserPlus, ClipboardList, Hammer, Unlock } from 'lucide-react';
import { getArchivedSeasons, getSeasonMvpDetails } from '@/app/actions/get-archived-seasons';
import { FACTIONS } from '@/lib/game-data';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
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
import { useToast } from '@/hooks/use-toast';
import { resetSeason } from '@/app/actions/reset-season';
import { updateMaintenanceStatus } from '@/app/actions/update-maintenance-status';
import { updateRegistrationStatus } from '@/app/actions/update-registration-status';
import { updateMissionLockStatus } from '@/app/actions/update-mission-lock-status';
import { updateCraftingLockStatus } from '@/app/actions/update-crafting-lock-status';
import { forceUnlockAllUsers } from '@/app/actions/force-unlock-all-users';
import { useDoc, useFirestore, useMemoFirebase } from '@/firebase';
import { doc } from 'firebase/firestore';
import type { MaintenanceStatus, RegistrationStatus, ArchivedSeason } from '@/lib/types';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

function ConflictManagement({ onActionComplete }: { onActionComplete: () => void }) {
  const { toast } = useToast();
  const [isResetting, setIsResetting] = useState(false);

  const handleResetSeason = async () => {
    setIsResetting(true);
    try {
      const result = await resetSeason();
      if (result.error) throw new Error(result.error);
      toast({
        title: '成功',
        description: '賽季已成功重置，並已封存舊賽季資料。',
      });
      onActionComplete();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: '重置失敗',
        description: error.message,
      });
    } finally {
      setIsResetting(false);
    }
  };

  return (
     <Card>
        <CardHeader>
            <CardTitle>陣營對抗管理</CardTitle>
            <CardDescription>
                重置陣營積分以開啟新賽季，並存檔當前賽季的結果。此動作會將目前的活躍玩家與原始分數封存，並計算加權分數後一併儲存。
            </CardDescription>
        </CardHeader>
        <CardContent>
             <AlertDialog>
                <AlertDialogTrigger asChild>
                    <Button variant="destructive" disabled={isResetting}>
                      {isResetting ? '重置中...' : '重置賽季積分'}
                    </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>您確定嗎？</AlertDialogTitle>
                        <AlertDialogDescription>
                            此操作將會封存當前賽季的所有積分與活躍玩家資料，並開啟一個全新的賽季。此操作無法復原。
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>取消</AlertDialogCancel>
                        <AlertDialogAction onClick={handleResetSeason}>確定重置</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </CardContent>
    </Card>
  )
}

function SystemSettingsManagement() {
    const { toast } = useToast();
    const firestore = useFirestore();
    
    const settingsDocRef = useMemoFirebase(() => firestore ? doc(firestore, 'system_settings', 'general') : null, [firestore]);
    const { data: settingsStatus, isLoading: isSettingsLoading } = useDoc<any>(settingsDocRef);
    
    const maintenanceDocRef = useMemoFirebase(() => firestore ? doc(firestore, 'globals', 'maintenance') : null, [firestore]);
    const { data: maintenanceStatus, isLoading: isMaintenanceLoading } = useDoc<MaintenanceStatus>(maintenanceDocRef);
    
    const registrationDocRef = useMemoFirebase(() => firestore ? doc(firestore, 'globals', 'registration') : null, [firestore]);
    const { data: registrationStatus, isLoading: isRegistrationLoading } = useDoc<RegistrationStatus>(registrationDocRef);

    const [isSaving, setIsSaving] = useState<Record<string, boolean>>({});
    const [missionLockReason, setMissionLockReason] = useState('');
    const [craftingLockReason, setCraftingLockReason] = useState('');

    useEffect(() => {
        if (settingsStatus) {
            setMissionLockReason(settingsStatus.missionLockReason || '');
            setCraftingLockReason(settingsStatus.craftingLockReason || '');
        }
    }, [settingsStatus]);


    const handleStatusToggle = async (type: 'maintenance' | 'registration', enabled: boolean) => {
        setIsSaving(prev => ({ ...prev, [type]: true }));
        try {
            let result;
            if (type === 'maintenance') {
                 result = await updateMaintenanceStatus(enabled);
            } else {
                 result = await updateRegistrationStatus(enabled);
            }
            if (result.error) throw new Error(result.error);
            toast({
                title: '成功',
                description: `${type === 'maintenance' ? '維護模式' : '註冊功能'}已${enabled ? '開啟' : '關閉'}。`,
            });
        } catch (error: any) {
            toast({
                variant: 'destructive',
                title: '操作失敗',
                description: error.message,
            });
        } finally {
            setIsSaving(prev => ({ ...prev, [type]: false }));
        }
    };

    const handleMissionLockToggle = async (enabled: boolean) => {
        setIsSaving(prev => ({ ...prev, missionLock: true }));
        try {
            const result = await updateMissionLockStatus(enabled, missionLockReason);
            if (result.error) throw new Error(result.error);
            toast({
                title: '成功',
                description: `任務提交功能已${enabled ? '鎖定' : '解鎖'}。`,
            });
        } catch (error: any) {
            toast({
                variant: 'destructive',
                title: '操作失敗',
                description: error.message,
            });
        } finally {
            setIsSaving(prev => ({ ...prev, missionLock: false }));
        }
    };
    
    const handleCraftingLockToggle = async (enabled: boolean) => {
        setIsSaving(prev => ({ ...prev, craftingLock: true }));
        try {
            const result = await updateCraftingLockStatus(enabled, craftingLockReason);
            if (result.error) throw new Error(result.error);
            toast({
                title: '成功',
                description: `裝備合成功能已${enabled ? '鎖定' : '解鎖'}。`,
            });
        } catch (error: any) {
            toast({
                variant: 'destructive',
                title: '操作失敗',
                description: error.message,
            });
        } finally {
            setIsSaving(prev => ({ ...prev, craftingLock: false }));
        }
    };

    const handleForceUnlock = async () => {
        setIsSaving(prev => ({ ...prev, forceUnlock: true }));
        try {
            const result = await forceUnlockAllUsers();
            if (result.success) {
                toast({ title: '操作成功', description: result.message });
            } else {
                throw new Error(result.message);
            }
        } catch (error: any) {
             toast({ variant: 'destructive', title: '操作失敗', description: error.message });
        } finally {
            setIsSaving(prev => ({ ...prev, forceUnlock: false }));
        }
    };
    
    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2"><Database className="h-5 w-5" /> 伺服器與系統設定</CardTitle>
                <CardDescription>管理伺服器維護模式、新玩家註冊、以及手動功能鎖定。</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                 {isMaintenanceLoading ? (
                    <Skeleton className="h-24 w-full" />
                ) : (
                    <div className="flex items-center space-x-4 p-4 border rounded-lg">
                        <Wrench className="h-6 w-6 text-muted-foreground" />
                        <div className="flex-1">
                             <Label htmlFor="maintenance-mode" className="font-semibold">維修模式</Label>
                             <p className="text-xs text-muted-foreground">開啟後，所有非管理員玩家將看到維修頁面。</p>
                        </div>
                        <Switch
                            id="maintenance-mode"
                            checked={maintenanceStatus?.isMaintenance || false}
                            onCheckedChange={(checked) => handleStatusToggle('maintenance', checked)}
                            disabled={isSaving['maintenance']}
                        />
                    </div>
                )}
                 {isRegistrationLoading ? (
                    <Skeleton className="h-24 w-full" />
                ) : (
                    <div className="flex items-center space-x-4 p-4 border rounded-lg">
                        <UserPlus className="h-6 w-6 text-muted-foreground" />
                        <div className="flex-1">
                             <Label htmlFor="registration-mode" className="font-semibold">註冊功能</Label>
                             <p className="text-xs text-muted-foreground">關閉後，登入頁面將隱藏註冊表單。</p>
                        </div>
                        <Switch
                            id="registration-mode"
                            checked={registrationStatus?.isOpen ?? true}
                            onCheckedChange={(checked) => handleStatusToggle('registration', checked)}
                            disabled={isSaving['registration']}
                        />
                    </div>
                )}
                 {isSettingsLoading ? (
                    <Skeleton className="h-40 w-full" />
                ) : (
                    <>
                        <div className="flex flex-col space-y-4 p-4 border rounded-lg">
                            <div className="flex items-center space-x-4">
                                <ClipboardList className="h-6 w-6 text-muted-foreground" />
                                <div className="flex-1">
                                    <Label htmlFor="mission-lock-mode" className="font-semibold">任務提交鎖定</Label>
                                    <p className="text-xs text-muted-foreground">手動鎖定所有任務提交功能。</p>
                                </div>
                                <Switch
                                    id="mission-lock-mode"
                                    checked={settingsStatus?.isMissionSubmissionLocked || false}
                                    onCheckedChange={(checked) => handleMissionLockToggle(checked)}
                                    disabled={isSaving['missionLock']}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="mission-lock-reason">任務鎖定原因 (顯示給玩家)</Label>
                                <Input 
                                    id="mission-lock-reason"
                                    value={missionLockReason}
                                    onChange={(e) => setMissionLockReason(e.target.value)}
                                    placeholder="例如：劇情鎖、維護中"
                                    disabled={isSaving['missionLock']}
                                />
                            </div>
                        </div>
                        <div className="flex flex-col space-y-4 p-4 border rounded-lg">
                            <div className="flex items-center space-x-4">
                                <Hammer className="h-6 w-6 text-muted-foreground" />
                                <div className="flex-1">
                                    <Label htmlFor="crafting-lock-mode" className="font-semibold">裝備合成鎖定</Label>
                                    <p className="text-xs text-muted-foreground">手動鎖定所有裝備合成功能。</p>
                                </div>
                                <Switch
                                    id="crafting-lock-mode"
                                    checked={settingsStatus?.isCraftingLocked || false}
                                    onCheckedChange={(checked) => handleCraftingLockToggle(checked)}
                                    disabled={isSaving['craftingLock']}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="crafting-lock-reason">合成鎖定原因 (顯示給玩家)</Label>
                                <Input 
                                    id="crafting-lock-reason"
                                    value={craftingLockReason}
                                    onChange={(e) => setCraftingLockReason(e.target.value)}
                                    placeholder="例如：共鬥期間、系統維護"
                                    disabled={isSaving['craftingLock']}
                                />
                            </div>
                        </div>
                        <div className="p-4 border rounded-lg border-amber-500/50 bg-amber-500/10">
                            <div className="flex items-start gap-4">
                                <Unlock className="h-6 w-6 text-amber-500 mt-1" />
                                <div className="flex-1">
                                    <h4 className="font-semibold text-amber-200">緊急修復工具</h4>
                                    <p className="text-xs text-amber-200/80 mt-1 mb-3">如果玩家因不明原因卡在「戰鬥鎖定」狀態，可使用此按鈕強制清除所有玩家的鎖定標記。請謹慎使用。</p>
                                    <AlertDialog>
                                        <AlertDialogTrigger asChild>
                                            <Button variant="outline" className="bg-amber-950/50 border-amber-500/50 text-amber-200 hover:bg-amber-900 hover:text-amber-100" disabled={isSaving['forceUnlock']}>
                                                {isSaving['forceUnlock'] ? '處理中...' : '強制解除所有玩家鎖定'}
                                            </Button>
                                        </AlertDialogTrigger>
                                        <AlertDialogContent>
                                            <AlertDialogHeader>
                                                <AlertDialogTitle>確認強制解鎖？</AlertDialogTitle>
                                                <AlertDialogDescription>
                                                    此操作將會查詢資料庫中所有 battleLock 旗標為 true 的玩家，並將其重設。這可能需要一些時間，且無法復原。
                                                </AlertDialogDescription>
                                            </AlertDialogHeader>
                                            <AlertDialogFooter>
                                                <AlertDialogCancel>取消</AlertDialogCancel>
                                                <AlertDialogAction onClick={handleForceUnlock}>我了解，確認執行</AlertDialogAction>
                                            </AlertDialogFooter>
                                        </AlertDialogContent>
                                    </AlertDialog>
                                </div>
                            </div>
                        </div>
                    </>
                )}
            </CardContent>
        </Card>
    );
}

export default function HistoryPage() {
  const { toast } = useToast();
  const [archivedSeasons, setArchivedSeasons] = useState<ArchivedSeason[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<ArchivedSeason | null>(null);
  const [mvpDetails, setMvpDetails] = useState<Record<string, string>>({});
  const [isMvpLoading, setIsMvpLoading] = useState(false);
  
  const yeluMVP = useMemo(() => {
    if (!selectedSeason || !mvpDetails) return "N/A";
    const mvpId = selectedSeason.yelu.mvp;
    return mvpId ? (mvpDetails[mvpId] || mvpId) : "N/A";
  }, [selectedSeason, mvpDetails]);

  const associationMVP = useMemo(() => {
    if (!selectedSeason || !mvpDetails) return "N/A";
    const mvpId = selectedSeason.association.mvp;
    return mvpId ? (mvpDetails[mvpId] || mvpId) : "N/A";
  }, [selectedSeason, mvpDetails]);

  const fetchMvpData = useCallback(async (season: ArchivedSeason | null) => {
    if (!season) return;
    
    const playerIds = [season.yelu.mvp, season.association.mvp].filter((id): id is string => !!id);
    if (playerIds.length === 0) {
      setMvpDetails({});
      return;
    }

    setIsMvpLoading(true);
    try {
      const { players, error } = await getSeasonMvpDetails(playerIds);
      if (error) {
        toast({ variant: 'destructive', title: '獲取 MVP 資料失敗', description: error });
      } else {
        setMvpDetails(players);
      }
    } catch(e: any) {
        toast({ variant: 'destructive', title: '獲取 MVP 資料失敗', description: e.message });
    } finally {
        setIsMvpLoading(false);
    }
  }, [toast]);
  
  const handleMvpModalOpen = (season: ArchivedSeason) => {
    setSelectedSeason(season);
    fetchMvpData(season);
  };

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const archiveResult = await getArchivedSeasons();
      if (archiveResult.error) throw new Error(archiveResult.error);
      setArchivedSeasons(archiveResult.seasons || []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const getWinnerBadge = (season: ArchivedSeason) => {
    const winnerId = season.winner;
    if (winnerId === 'draw') {
        return <Badge variant="secondary">平手</Badge>;
    }
    const faction = FACTIONS[winnerId as keyof typeof FACTIONS];
    if (!faction) {
        return <Badge variant="secondary">{winnerId || '未知'}</Badge>;
    }
    return <Badge style={{ backgroundColor: faction.color, color: 'white' }}>{faction.name}</Badge>;
  }

  return (
    <div className="w-full">
        <Tabs defaultValue="history">
            <TabsList className="grid grid-cols-2">
                <TabsTrigger value="history">歷史賽季</TabsTrigger>
                <TabsTrigger value="database">資料庫與系統</TabsTrigger>
            </TabsList>
            <TabsContent value="history" className="mt-4">
                <Card>
                    <CardHeader>
                      <div className="flex justify-between items-center">
                        <CardTitle className="font-headline text-2xl">過往月度紀錄</CardTitle>
                        <Button onClick={fetchData} variant="ghost" size="icon" disabled={isLoading}>
                            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
                        </Button>
                      </div>
                      <CardDescription>查看過往賽季的戰績與貢獻 MVP。分數已根據人數進行加權。</CardDescription>
                    </CardHeader>
                    <CardContent>
                       <div className="border rounded-md">
                        {isLoading ? <Skeleton className="h-48 w-full"/> : 
                         archivedSeasons && archivedSeasons.length > 0 ? (
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead>紀錄結束日期</TableHead>
                                <TableHead>夜鷺分數 (加權)</TableHead>
                                <TableHead>協會分數 (加權)</TableHead>
                                <TableHead className="text-center">當期贏家</TableHead>
                                <TableHead className="text-right">操作</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {archivedSeasons.map(season => (
                                <TableRow key={season.id}>
                                  <TableCell>{new Date(season.archivedAt).toLocaleDateString()}</TableCell>
                                  <TableCell>{(season.yelu?.finalScore ?? 0).toLocaleString()}</TableCell>
                                  <TableCell>{(season.association?.finalScore ?? 0).toLocaleString()}</TableCell>
                                  <TableCell className="text-center">{getWinnerBadge(season)}</TableCell>
                                  <TableCell className="text-right">
                                    <AlertDialog>
                                        <AlertDialogTrigger asChild>
                                            <Button variant="outline" size="sm" onClick={() => handleMvpModalOpen(season)}>查詢貢獻 MVP</Button>
                                        </AlertDialogTrigger>
                                        <AlertDialogContent>
                                            <AlertDialogHeader>
                                                <AlertDialogTitle>當期貢獻 MVP</AlertDialogTitle>
                                                <AlertDialogDescription>
                                                    此處顯示在 {selectedSeason && new Date(selectedSeason.archivedAt).toLocaleDateString()} 結算的賽季中，各陣營貢獻最高的玩家。
                                                </AlertDialogDescription>
                                            </AlertDialogHeader>
                                            {isMvpLoading ? <Skeleton className="h-24 w-full"/> : selectedSeason && (
                                                <div className="grid grid-cols-2 gap-4 py-4">
                                                    <div className="flex flex-col items-center gap-2 p-4 rounded-md border">
                                                        <h4 className="font-semibold" style={{color: FACTIONS.yelu.color}}>夜鷺 MVP</h4>
                                                        <p className="font-mono">{yeluMVP}</p>
                                                    </div>
                                                    <div className="flex flex-col items-center gap-2 p-4 rounded-md border">
                                                        <h4 className="font-semibold" style={{color: FACTIONS.association.color}}>協會 MVP</h4>
                                                        <p className="font-mono">{associationMVP}</p>
                                                    </div>
                                                </div>
                                            )}
                                            <AlertDialogFooter>
                                                <AlertDialogCancel>關閉</AlertDialogCancel>
                                            </AlertDialogFooter>
                                        </AlertDialogContent>
                                    </AlertDialog>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        ) : (
                          <div className="text-center text-muted-foreground py-12">
                            <Trophy className="mx-auto h-8 w-8 mb-2" />
                            沒有過往月度紀錄
                          </div>
                        )}
                        </div>
                    </CardContent>
                </Card>
            </TabsContent>
            <TabsContent value="database" className="mt-4 space-y-6">
                <ConflictManagement onActionComplete={fetchData} />
                <SystemSettingsManagement />
            </TabsContent>
        </Tabs>
    </div>
  );
}
