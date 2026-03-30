'use client';

import { useState, useCallback } from 'react';
import { useToast } from '@/hooks/use-toast';
import { distributeRewards, FilterCriteria } from '@/app/actions/distribute-rewards';
import { getUsersPaginated } from '@/app/actions/get-admin-data-paginated';
import type { Item, Title, User } from '@/lib/types';
import { FACTIONS, RACES } from '@/lib/game-data';

import { UserSearchComboBox } from '@/components/admin/UserSearchComboBox';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { RotateCcw, X, Loader2 } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';


export default function RewardDistribution({ items, titles, isLoading }: { items: Item[], titles: Title[], isLoading: boolean }) {
    const { toast } = useToast();
    const [mode, setMode] = useState<'filter' | 'list'>('filter');
    const [filters, setFilters] = useState<FilterCriteria>({});
    const [rewards, setRewards] = useState({ honorPoints: 0, currency: 0, itemIds: [''] as string[], titleId: '', logMessage: '' });
    const [selectedUsers, setSelectedUsers] = useState<{ id: string; roleName: string }[]>([]);
    const [preview, setPreview] = useState<{ count: number; users: { id: string; roleName: string }[] } | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [bulkInput, setBulkInput] = useState('');

    const [allUsers, setAllUsers] = useState<User[]>([]);
    const [isUsersLoading, setIsUsersLoading] = useState(false);
    const [isUsersLoaded, setIsUsersLoaded] = useState(false);

    const loadAllUsers = useCallback(async () => {
        if (isUsersLoaded) return; // 已載入過就不重複抓取
        setIsUsersLoading(true);
        try {
            const result = await getUsersPaginated({ limit: 10000 });
            if (result.error) {
                toast({ variant: 'destructive', title: '獲取玩家列表失敗', description: result.error });
            } else {
                setAllUsers(result.users || []);
            }
            setIsUsersLoaded(true);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '獲取玩家列表失敗', description: e.message });
        } finally {
            setIsUsersLoading(false);
        }
    }, [isUsersLoaded, toast]);


    const handleBulkAdd = () => {
        if (!bulkInput.trim()) return;
        if (!isUsersLoaded) {
            toast({ variant: 'destructive', title: '請稍候', description: '玩家資料尚在載入中...' });
            return;
        }

        const namesToFind = bulkInput.split(',').map(name => name.trim()).filter(name => name);
        if (namesToFind.length === 0) return;

        const usersByName = new Map(allUsers.map(u => [u.roleName, u]));
        
        const newlyFoundUsers: { id: string; roleName: string }[] = [];
        const notFoundNames: string[] = [];

        namesToFind.forEach(name => {
            const user = usersByName.get(name);
            if (user) {
                newlyFoundUsers.push({ id: user.id, roleName: user.roleName });
            } else {
                notFoundNames.push(name);
            }
        });

        const existingIds = new Set(selectedUsers.map(u => u.id));
        const uniqueNewUsers = newlyFoundUsers.filter(u => !existingIds.has(u.id));

        if (uniqueNewUsers.length > 0) {
            setSelectedUsers(prev => [...prev, ...uniqueNewUsers]);
            toast({
                title: '加入成功',
                description: `已將 ${uniqueNewUsers.length} 位玩家加入列表。`,
            });
        }

        if (notFoundNames.length > 0) {
            toast({
                variant: 'destructive',
                title: '部分玩家未找到',
                description: `找不到以下玩家：${notFoundNames.join(', ')}`,
                duration: 8000,
            });
        }
        
        setBulkInput('');
    };

    const handleAddUser = (userId: string, roleName: string) => {
        setSelectedUsers((prev) => {
            if (prev.some((u) => u.id === userId)) {
                toast({
                    title: '提示',
                    description: `玩家 ${roleName} 已在發放列表中。`,
                });
                return prev;
            }
            return [...prev, { id: userId, roleName: roleName }];
        });
    };

    const handleRemoveUser = (userId: string) => {
        setSelectedUsers((prev) => prev.filter((u) => u.id !== userId));
    };

    const handleReset = () => {
        setFilters({});
        setRewards({ honorPoints: 0, currency: 0, itemIds: [''], titleId: '', logMessage: '' });
        setSelectedUsers([]);
        setPreview(null);
        toast({ title: '已重設', description: '所有篩選和獎勵條件都已清空。' });
    };

    const handlePreview = async () => {
        setIsProcessing(true);
        setPreview(null);
        try {
            const payload = {
                targetUserIds: mode === 'list' ? selectedUsers.map(u => u.id) : undefined,
                filters: mode === 'filter' ? filters : undefined,
                rewards: { logMessage: "Preview" },
            };
            
            if (mode === 'list' && selectedUsers.length === 0) {
                toast({ variant: 'destructive', title: '錯誤', description: '請至少選擇一位玩家。'});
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

        const userIdsToDistribute = mode === 'list' 
            ? selectedUsers.map(u => u.id)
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
                    itemIds: rewards.itemIds.filter(id => id && id.trim() !== '') || undefined,
                    titleId: rewards.titleId || undefined,
                    logMessage: rewards.logMessage,
                },
            });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: `已向 ${result.processedCount} 位玩家發放獎勵。` });
            handleReset();
            setIsUsersLoaded(false);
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
                使用複合篩選條件或指定玩家列表來發放獎勵。
            </p>
            
            <Card className="mt-4">
                <CardHeader>
                    <CardTitle>1. 選擇目標</CardTitle>
                </CardHeader>
                <CardContent>
                    <RadioGroup value={mode} onValueChange={(v) => { setMode(v as any); setFilters({}); setPreview(null); setSelectedUsers([]); if (v === 'list') loadAllUsers(); }} className="mb-4">
                        <div className="flex items-center space-x-2"><RadioGroupItem value="filter" id="filter" /><Label htmlFor="filter">複合篩選</Label></div>
                        <div className="flex items-center space-x-2"><RadioGroupItem value="list" id="list" /><Label htmlFor="list">指定玩家列表</Label></div>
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
                    {mode === 'list' && (
                        <div className="p-4 border rounded-md bg-muted/30 space-y-4">
                            {isUsersLoading && (
                                <div className="text-center text-muted-foreground py-4">
                                    <Loader2 className="h-4 w-4 animate-spin mx-auto mb-2" />
                                    <p className="text-sm">正在載入玩家資料...</p>
                                </div>
                            )}
                            <div className="space-y-2">
                                <Label>批量新增玩家</Label>
                                <Textarea
                                    placeholder="以逗號分隔玩家名稱，例如：玩家A, 玩家B, 玩家C"
                                    value={bulkInput}
                                    onChange={(e) => setBulkInput(e.target.value)}
                                    rows={3}
                                />
                                <Button onClick={handleBulkAdd} className="w-full" disabled={isProcessing || isUsersLoading}>批量加入</Button>
                            </div>

                            <div className="relative">
                                <div className="absolute inset-0 flex items-center">
                                    <span className="w-full border-t" />
                                </div>
                                <div className="relative flex justify-center text-xs uppercase">
                                    <span className="bg-muted/30 px-2 text-muted-foreground">
                                        或逐一搜尋
                                    </span>
                                </div>
                            </div>

                            <div className="space-y-2">
                                <Label>新增玩家</Label>
                                <UserSearchComboBox onSelect={handleAddUser} selectedUserId={''} />
                            </div>
                            
                            {selectedUsers.length > 0 && (
                                <div className="space-y-2">
                                    <Label>發放對象 ({selectedUsers.length})</Label>
                                    <ScrollArea className="h-32 border rounded-md bg-background p-2">
                                        <div className="space-y-1">
                                        {selectedUsers.map((user) => (
                                            <div key={user.id} className="flex items-center justify-between rounded-md bg-secondary p-1.5 px-2 text-sm">
                                                <span>{user.roleName}</span>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    className="h-6 w-6"
                                                    onClick={() => handleRemoveUser(user.id)}
                                                >
                                                    <X className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        ))}
                                        </div>
                                    </ScrollArea>
                                </div>
                            )}
                        </div>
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
                            {rewards.itemIds.map((itemId, index) => (
                                <div key={index} className="flex items-center gap-2">
                                    <Select
                                        value={itemId || 'none'}
                                        onValueChange={(v) => {
                                            const newItems = [...rewards.itemIds];
                                            newItems[index] = v === 'none' ? '' : v;
                                            setRewards(r => ({ ...r, itemIds: newItems }));
                                        }}
                                    >
                                        <SelectTrigger className="flex-1"><SelectValue placeholder="選擇道具" /></SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="none">無</SelectItem>
                                            {items.map(i => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                    {index > 0 && (
                                        <Button
                                           type="button" variant="ghost" size="icon"
                                           onClick={() => setRewards(r => ({ ...r, itemIds: r.itemIds.filter((_, i) => i !== index) }))}
                                        >
                                           <X className="h-4 w-4 text-destructive" />
                                       </Button>
                                )}
                            </div>
                         ))}
                         <Button
                             type="button" variant="outline" size="sm"
                             onClick={() => setRewards(r => ({ ...r, itemIds: [...r.itemIds, ''] }))}
                         >
                             + 新增道具
                         </Button>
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
