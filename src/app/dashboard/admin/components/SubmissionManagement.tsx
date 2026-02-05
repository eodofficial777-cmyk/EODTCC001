'use client';

import { useState, useCallback, useEffect } from 'react';
import { useToast } from '@/hooks/use-toast';
import { getSubmissionsPaginated } from '@/app/actions/get-admin-data-paginated';
import { revokeTaskSubmission } from '@/app/actions/revoke-task';
import type { Task, TaskType } from '@/lib/types';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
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
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Loader2, Ban } from 'lucide-react';
import Link from 'next/link';

function RevokeDialog({ task, taskTypeName, onRevoke }: { task: Task, taskTypeName: string, onRevoke: (taskId: string, reason: string) => Promise<void> }) {
    const [isOpen, setIsOpen] = useState(false);
    const [reason, setReason] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    const handleConfirm = async () => {
        if (!reason) {
            alert('請輸入撤回原因。');
            return;
        }
        setIsSaving(true);
        await onRevoke(task.id, reason);
        setIsSaving(false);
        setIsOpen(false);
        setReason('');
    };

    return (
        <AlertDialog open={isOpen} onOpenChange={setIsOpen}>
            <AlertDialogTrigger asChild>
                <Button variant="destructive" size="sm">
                    <Ban className="mr-2 h-4 w-4" />
                    撤回
                </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>確認撤回任務提交？</AlertDialogTitle>
                    <AlertDialogDescription>
                        您即將撤回玩家 <strong>{task.userName}</strong> 提交的任務「{taskTypeName}」。系統將會扣除先前發放的獎勵（榮譽、貨幣），並嘗試回收道具。此動作無法復原。
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="py-4">
                    <Label htmlFor="revoke-reason">撤回原因 (將記錄在玩家的活動日誌中)</Label>
                    <Textarea
                        id="revoke-reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="例如：不符合任務要求、重複提交等。"
                    />
                </div>
                <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction onClick={handleConfirm} disabled={!reason || isSaving}>
                        {isSaving ? '處理中...' : '確認撤回'}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

export default function SubmissionManagement({ taskTypes }: { taskTypes: TaskType[] }) {
    const { toast } = useToast();
    const [submissions, setSubmissions] = useState<Task[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isLoadingMore, setIsLoadingMore] = useState(false);
    const [lastVisibleId, setLastVisibleId] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [userName, setUserName] = useState('');
    const [status, setStatus] = useState<'all' | 'approved' | 'pending' | 'rejected' | 'revoked'>('all');

    const taskTypesMap = new Map(taskTypes.map(t => [t.id, t.name]));

    const fetchSubmissions = useCallback(async (currentUserName: string, currentStatus: typeof status, loadMore = false) => {
        // 1. 省流量邏輯：如果是「全新搜尋」且「沒有輸入名字」且「狀態是 all」，則不動作
        // 這樣一進頁面不會載入任何東西，除非您切換狀態或輸入名字
        if (!loadMore && !currentUserName && currentStatus === 'all') {
            setSubmissions([]);
            setHasMore(false);
            setIsLoading(false);
            return;
        }
    
        if (loadMore) {
            setIsLoadingMore(true);
        } else {
            setIsLoading(true);
        }
    
        try {
            const result = await getSubmissionsPaginated({
                limit: 15,
                lastVisibleId: loadMore ? lastVisibleId : null,
                userName: currentUserName || undefined, // 傳遞名字給後端
                status: currentStatus,
            });
    
            if (result.error) throw new Error(result.error);
            
            const validTasks = (result.tasks || []).filter(t => t.status !== 'revoked');

            if (loadMore) {
                setSubmissions(prev => [...prev, ...validTasks]);
            } else {
                setSubmissions(validTasks);
            }
            
            setLastVisibleId(result.lastDocId || null);
            setHasMore(!!result.lastDocId);
        } catch (e: any) {
            toast({ variant: 'destructive', title: '搜尋失敗', description: e.message });
        } finally {
            setIsLoading(false);
            setIsLoadingMore(false);
        }
    }, [lastVisibleId, toast]);

    useEffect(() => {
        const handler = setTimeout(() => {
            fetchSubmissions(userName, status, false);
        }, 500); // Debounce search
        return () => clearTimeout(handler);
    }, [userName, status, fetchSubmissions]);


    const handleRevoke = async (taskId: string, reason: string) => {
        try {
            const result = await revokeTaskSubmission({ taskId, reason });
            if (result.error) throw new Error(result.error);
            toast({ title: '成功', description: '任務提交已成功撤回。' });
            fetchSubmissions(userName, status, false); // Refresh list
        } catch (e: any) {
            toast({ variant: 'destructive', title: '撤回失敗', description: e.message });
        }
    };

    const getStatusBadge = (status: Task['status']) => {
        switch (status) {
            case 'approved': return <Badge variant="secondary" className="bg-green-600 text-white">已通過</Badge>;
            case 'rejected': return <Badge variant="destructive">未通過</Badge>;
            case 'pending': return <Badge variant="outline">審核中</Badge>;
            case 'revoked': return <Badge variant="destructive" className="bg-zinc-500">已撤回</Badge>;
            default: return <Badge>{status}</Badge>;
        }
    };

    return (
        <div>
            <h3 className="text-lg font-semibold">投稿管理</h3>
            <p className="text-muted-foreground mt-1 text-sm">
                搜尋並管理所有玩家的任務提交紀錄，包含撤回已通過的獎勵。
            </p>
            <div className="my-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                <Input
                    placeholder="搜尋玩家名稱..."
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                />
                <Select value={status} onValueChange={(v) => setStatus(v as any)}>
                    <SelectTrigger>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">所有狀態</SelectItem>
                        <SelectItem value="approved">已通過</SelectItem>
                        <SelectItem value="pending">審核中</SelectItem>
                        <SelectItem value="rejected">未通過</SelectItem>
                    </SelectContent>
                </Select>
            </div>
            <div className="border rounded-md">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>玩家</TableHead>
                            <TableHead>任務</TableHead>
                            <TableHead>提交日期</TableHead>
                            <TableHead>狀態</TableHead>
                            <TableHead className="text-right">操作</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {isLoading ? (
                            Array.from({ length: 5 }).map((_, i) => (
                                <TableRow key={i}><TableCell colSpan={5}><Skeleton className="h-10 w-full" /></TableCell></TableRow>
                            ))
                        ) : submissions.length > 0 ? (
                            submissions.map(task => (
                                <TableRow key={task.id}>
                                    <TableCell>{task.userName}</TableCell>
                                    <TableCell>
                                        <p className="font-medium">{task.title}</p>
                                        <p className="text-xs text-muted-foreground">{taskTypesMap.get(task.taskTypeId) || task.taskTypeId}</p>
                                    </TableCell>
                                    <TableCell className="text-xs">{new Date(task.submissionDate).toLocaleString()}</TableCell>
                                    <TableCell>{getStatusBadge(task.status)}</TableCell>
                                    <TableCell className="text-right">
                                        <div className="flex gap-2 justify-end">
                                            <Button asChild variant="outline" size="sm"><Link href={task.submissionUrl} target="_blank">查看噗文</Link></Button>
                                            {task.status === 'approved' && (
                                                <RevokeDialog task={task} taskTypeName={taskTypesMap.get(task.taskTypeId) || ''} onRevoke={handleRevoke} />
                                            )}
                                        </div>
                                    </TableCell>
                                </TableRow>
                            ))
                        ) : (
                            <TableRow><TableCell colSpan={5} className="h-24 text-center">找不到符合條件的提交紀錄</TableCell></TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>
            {hasMore && !isLoading && (
                <div className="flex justify-center mt-4">
                    <Button onClick={() => fetchSubmissions(userName, status, true)} disabled={isLoadingMore}>
                        {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> 載入中...</> : '載入更多'}
                    </Button>
                </div>
            )}
        </div>
    );
}
