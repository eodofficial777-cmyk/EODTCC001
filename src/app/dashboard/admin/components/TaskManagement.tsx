
'use client';
import { useState, useCallback, useEffect } from 'react';
import Link from 'next/link';

import { useToast } from '@/hooks/use-toast';
import { getPendingTasksPaginated } from '@/app/actions/get-admin-data-paginated';
import { updateTaskType } from '@/app/actions/update-task-type';
import { updateTaskStatus } from '@/app/actions/update-task-status';
import { FACTIONS } from '@/lib/game-data';

import type { Task, TaskType, Item, Title } from '@/lib/types';

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardFooter,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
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
import { RefreshCw, ThumbsUp, ThumbsDown, Edit, Trash2, Plus, Loader2 } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';

const categories = [
    { value: 'main', label: '主線' },
    { value: 'side', label: '支線' },
    { value: 'special', label: '特殊' },
    { value: 'general', label: '一般' },
];

function RejectDialog({ task, taskTypeName, onReject }: { task: Task, taskTypeName: string, onReject: (taskId: string, reason: string) => Promise<void> }) {
    const [isOpen, setIsOpen] = useState(false);
    const [reason, setReason] = useState('');
    const [isSaving, setIsSaving] = useState(false);

    const handleConfirm = async () => {
        setIsSaving(true);
        await onReject(task.id, reason);
        setIsSaving(false);
        setIsOpen(false);
        setReason('');
    };

    return (
        <AlertDialog open={isOpen} onOpenChange={setIsOpen}>
            <AlertDialogTrigger asChild>
                <Button size="icon" variant="ghost" className="text-red-500 hover:text-red-600">
                    <ThumbsDown className="h-4 w-4"/>
                </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>拒絕任務提交</AlertDialogTitle>
                    <AlertDialogDescription>
                        您即將拒絕玩家 <strong>{task.userName}</strong> 提交的任務「{taskTypeName}」。
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="py-4">
                    <Label htmlFor="reject-reason">拒絕原因（選填，將記錄在玩家的活動日誌中）</Label>
                    <Textarea
                        id="reject-reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="例如：內容不符合要求、噗文連結錯誤等。"
                    />
                </div>
                <AlertDialogFooter>
                    <AlertDialogCancel>取消</AlertDialogCancel>
                    <AlertDialogAction onClick={handleConfirm} disabled={isSaving}>
                        {isSaving ? '處理中...' : '確認拒絕'}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}

function TaskTypeEditor({
  taskType,
  onSave,
  onCancel,
  isSaving,
  items,
  titles,
}: {
  taskType: Partial<TaskType>;
  onSave: (task: Partial<TaskType>) => void;
  onCancel: () => void;
  isSaving: boolean;
  items: any[];
  titles: any[];
}) {
  const [editedTask, setEditedTask] = useState<Partial<TaskType>>(taskType.id ? taskType : {...taskType, category: 'general'});

  const handleSave = () => {
    if (!editedTask.name || !editedTask.id) {
        alert('ID 和名稱為必填項目');
        return;
    }
    // 清理空的道具
    const cleaned = {
        ...editedTask,
        itemsAwarded: (editedTask.itemsAwarded || []).filter(id => id && id.trim() !== ''),
    };
    onSave(cleaned);
  };

  return (
    <Card className="mt-4 bg-muted/30">
      <CardHeader>
        <CardTitle>{taskType.id ? '編輯任務類型' : '新增任務類型'}</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
            <Label htmlFor="task-id">ID (英文，不可重複)</Label>
            <Input id="task-id" value={editedTask.id || ''} onChange={e => setEditedTask({...editedTask, id: e.target.value })} disabled={!!taskType.id} placeholder="例如：main, general-1"/>
        </div>
        <div className="space-y-2">
            <Label htmlFor="task-name">名稱</Label>
            <Input id="task-name" value={editedTask.name || ''} onChange={e => setEditedTask({...editedTask, name: e.target.value })} placeholder="例如：主線任務、夜鷺主線一"/>
        </div>
        <div className="space-y-2">
             <Label htmlFor="task-category">類型</Label>
             <Select onValueChange={(value) => setEditedTask({ ...editedTask, category: value as TaskType['category'] })} value={editedTask.category || 'general'}>
                <SelectTrigger id="task-category">
                    <SelectValue placeholder="選擇分類"/>
                </SelectTrigger>
                <SelectContent>
                    {categories.map(cat => (
                        <SelectItem key={cat.value} value={cat.value}>{cat.label}</SelectItem>
                    ))}
                </SelectContent>
             </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="task-faction">所屬陣營</Label>
          <Select 
              onValueChange={(value) => setEditedTask({ ...editedTask, factionId: value as TaskType['factionId'] })} 
              value={editedTask.factionId || 'all'}
          >
              <SelectTrigger id="task-faction">
                  <SelectValue placeholder="選擇陣營"/>
              </SelectTrigger>
              <SelectContent>
                  <SelectItem value="all">通用（所有陣營）</SelectItem>
                  <SelectItem value="yelu">夜鷺</SelectItem>
                  <SelectItem value="association">協會</SelectItem>
                  <SelectItem value="wanderer">流浪者</SelectItem>
              </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">玩家只能看到自己陣營和通用的任務。</p>
        </div>
        <div className="space-y-2">
            <Label htmlFor="task-exclusive-group">互斥群組 ID (選填)</Label>
            <Input id="task-exclusive-group" value={editedTask.exclusiveGroupId || ''} onChange={e => setEditedTask({...editedTask, exclusiveGroupId: e.target.value })} placeholder="例如：main-quest-1"/>
             <p className="text-xs text-muted-foreground">屬於同一個 ID 的任務，玩家只能擇一完成。</p>
        </div>
        <div className="md:col-span-2 space-y-2">
            <Label htmlFor="task-desc">描述</Label>
            <Textarea id="task-desc" value={editedTask.description || ''} onChange={e => setEditedTask({...editedTask, description: e.target.value })} placeholder="任務的詳細說明"/>
        </div>
         <div className="space-y-2">
            <Label htmlFor="task-honor">榮譽點</Label>
            <Input id="task-honor" type="number" value={editedTask.honorPoints || 0} onChange={e => setEditedTask({...editedTask, honorPoints: parseInt(e.target.value) || 0 })} />
        </div>
         <div className="space-y-2">
            <Label htmlFor="task-currency">貨幣</Label>
            <Input id="task-currency" type="number" value={editedTask.currency || 0} onChange={e => setEditedTask({...editedTask, currency: parseInt(e.target.value) || 0 })} />
        </div>
        <div className="space-y-2">
            <Label htmlFor="task-title">稱號獎勵 (選填)</Label>
            <Select onValueChange={(value) => setEditedTask({ ...editedTask, titleAwarded: value === 'none' ? undefined : value })} value={editedTask.titleAwarded || 'none'}>
                <SelectTrigger id="task-title">
                    <SelectValue placeholder="選擇稱號獎勵" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="none">無</SelectItem>
                    {titles.map(title => (
                        <SelectItem key={title.id} value={title.id}>{title.name}</SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {editedTask.titleAwarded && (
                <div className="flex items-center space-x-2 pt-2">
                    <Checkbox
                        id="hide-title-award"
                        checked={editedTask.hideTitleAward}
                        onCheckedChange={checked => setEditedTask({...editedTask, hideTitleAward: !!checked})}
                    />
                    <Label htmlFor="hide-title-award" className="text-sm font-normal">
                        隱藏獎勵 (顯示 ???)
                    </Label>
                </div>
            )}
        </div>
        <div className="md:col-span-2 space-y-2">
            <Label>物品獎勵</Label>
            <div className="space-y-2">
                {(editedTask.itemsAwarded || []).map((itemId, index) => (
                    <div key={index} className="flex items-center gap-2">
                        <Select 
                            value={itemId} 
                            onValueChange={(value) => {
                                const newItems = [...(editedTask.itemsAwarded || [])];
                                newItems[index] = value;
                                setEditedTask({...editedTask, itemsAwarded: newItems});
                            }}
                        >
                            <SelectTrigger className="flex-1">
                                <SelectValue placeholder="請選擇一個道具" />
                            </SelectTrigger>
                            <SelectContent>
                                {items.map(item => (
                                    <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Button 
                            type="button" variant="ghost" size="icon"
                            onClick={() => {
                                const newItems = (editedTask.itemsAwarded || []).filter((_, i) => i !== index);
                                setEditedTask({...editedTask, itemsAwarded: newItems});
                            }}
                        >
                            <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                    </div>
                ))}
                <Button 
                    type="button" variant="outline" size="sm"
                    onClick={() => setEditedTask({...editedTask, itemsAwarded: [...(editedTask.itemsAwarded || []), '']})}
                >
                    <Plus className="h-4 w-4 mr-1" /> 新增道具
                </Button>
            </div>
            <div className="flex items-center space-x-2 pt-2">
                <Checkbox
                    id="hide-item-award"
                    checked={editedTask.hideItemAward}
                    onCheckedChange={checked => setEditedTask({...editedTask, hideItemAward: !!checked})}
                />
                <Label htmlFor="hide-item-award" className="text-sm font-normal">隱藏獎勵 (顯示 ???)</Label>
            </div>
        </div>
        <div className="flex items-center space-x-2">
            <Checkbox 
                id="requires-approval" 
                checked={editedTask.requiresApproval} 
                onCheckedChange={checked => setEditedTask({...editedTask, requiresApproval: !!checked})}
            />
            <Label htmlFor="requires-approval" className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">
                任務須經審核
            </Label>
        </div>
        <div className="flex items-center space-x-2">
            <Checkbox 
                id="single-submission" 
                checked={editedTask.singleSubmission}
                onCheckedChange={checked => setEditedTask({...editedTask, singleSubmission: !!checked})}
            />
            <Label htmlFor="single-submission" className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">
                任務只能繳交一次
            </Label>
        </div>
      </CardContent>
      <CardFooter className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>取消</Button>
        <Button onClick={handleSave} disabled={isSaving}>{isSaving ? "儲存中..." : "儲存"}</Button>
      </CardFooter>
    </Card>
  );
}

export default function TaskManagement({ taskTypes, items, titles, onRefresh }: { taskTypes: TaskType[], items: Item[], titles: Title[], onRefresh: () => void }) {
  const { toast } = useToast();
  const [isSaving, setIsSaving] = useState(false);
  const [isProcessing, setIsProcessing] = useState<Record<string, boolean>>({});
  const [editingTask, setEditingTask] = useState<Partial<TaskType> | null>(null);
  const [pendingTasks, setPendingTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [lastTaskId, setLastTaskId] = useState<string | null>(null);

  const fetchTasks = useCallback(async (loadMore = false, cursorId: string | null = null) => {
    if (!loadMore) {
        setIsLoading(true);
        setPendingTasks([]);
        setLastTaskId(null);
    } else {
        setIsLoadingMore(true);
    }

    try {
        const result = await getPendingTasksPaginated({ lastVisibleId: loadMore ? cursorId : null });
        if (result.error) throw new Error(result.error);
        
        setPendingTasks(prev => loadMore ? [...prev, ...result.tasks] : result.tasks);
        setLastTaskId(result.lastDocId);
    } catch(e: any) {
        toast({ variant: 'destructive', title: '讀取待審核任務失敗', description: e.message });
    } finally {
        setIsLoading(false);
        setIsLoadingMore(false);
    }
}, [toast]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  const handleUpdateStatus = async (task: Task, status: 'approved' | 'rejected', rejectionReason?: string) => {
    setIsProcessing(prev => ({...prev, [task.id]: true}));
    try {
        const result = await updateTaskStatus({ taskId: task.id, status, rejectionReason });
        if (result.error) throw new Error(result.error);
        toast({ title: '成功', description: `任務「${task.title}」已${status === 'approved' ? '批准' : '拒絕'}`});
        fetchTasks(); // Re-fetch to update the list
    } catch(e: any) {
        toast({ variant: 'destructive', title: '操作失敗', description: e.message });
    } finally {
        setIsProcessing(prev => ({...prev, [task.id]: false}));
    }
  }
  
  const handleSaveType = async (taskData: Partial<TaskType>) => {
    setIsSaving(true);
    try {
        const result = await updateTaskType(taskData as TaskType & { id: string });
        if (result.error) throw new Error(result.error);
        toast({ title: '成功', description: '任務類型已儲存。' });
        setEditingTask(null);
        onRefresh();
    } catch (error: any) {
        toast({ variant: 'destructive', title: '儲存失败', description: error.message });
    } finally {
        setIsSaving(false);
    }
  };

  const getTaskTypeName = (id: string) => taskTypes.find(t => t.id === id)?.name || id;

  return (
    <div>
        <div className="flex justify-between items-center mb-4">
          <div>
            <h3 className="text-lg font-semibold">任務中心</h3>
            <p className="text-muted-foreground mt-1 text-sm">
                審核玩家提交的任務，並管理可用的任務類型。
            </p>
          </div>
          <Button onClick={() => fetchTasks(false)} variant="outline" size="icon" disabled={isLoading}>
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
        
        <Card>
            <CardHeader><CardTitle>待審核任務</CardTitle></CardHeader>
            <CardContent>
                <Table>
                    <TableHeader><TableRow><TableHead>提交者</TableHead><TableHead>任務</TableHead><TableHead>連結</TableHead><TableHead className="text-right">操作</TableHead></TableRow></TableHeader>
                    <TableBody>
                        {isLoading ? <TableRow><TableCell colSpan={4}><Skeleton className="w-full h-10"/></TableCell></TableRow>
                        : pendingTasks.length > 0 ? pendingTasks.map(task => (
                            <TableRow key={task.id}>
                                <TableCell>{task.userName}</TableCell>
                                <TableCell>
                                    <p className="font-medium">{task.title}</p>
                                    <p className="text-xs text-muted-foreground">{getTaskTypeName(task.taskTypeId)}</p>
                                </TableCell>
                                <TableCell><Link href={task.submissionUrl} target="_blank" className="text-primary hover:underline">查看噗文</Link></TableCell>
                                <TableCell className="text-right space-x-2">
                                    <Button size="icon" variant="ghost" className="text-green-500 hover:text-green-600" onClick={() => handleUpdateStatus(task, 'approved')} disabled={isProcessing[task.id]}><ThumbsUp className="h-4 w-4"/></Button>
                                    <RejectDialog 
                                        task={task} 
                                        taskTypeName={getTaskTypeName(task.taskTypeId)} 
                                        onReject={async (taskId, reason) => handleUpdateStatus(task, 'rejected', reason)} 
                                    />
                                </TableCell>
                            </TableRow>
                        )) : <TableRow><TableCell colSpan={4} className="h-24 text-center">沒有待審核的任務</TableCell></TableRow>}
                    </TableBody>
                </Table>
                 {lastTaskId && (
                    <div className="flex justify-center mt-4">
                        <Button onClick={() => fetchTasks(true, lastTaskId)} disabled={isLoadingMore}>
                            {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
                        </Button>
                    </div>
                )}
            </CardContent>
        </Card>

        <div className="mt-8">
          <div className="flex justify-between items-center mb-4">
              <div>
                  <h3 className="text-lg font-semibold">任務類型管理</h3>
                  <p className="text-muted-foreground mt-1 text-sm">
                      新增、編輯或刪除玩家可提交的任務種類。
                  </p>
              </div>
              <Button onClick={() => setEditingTask({})} disabled={!!editingTask}>
                  新增任務類型
              </Button>
          </div>
          {editingTask && (
              <TaskTypeEditor 
                  taskType={editingTask}
                  onSave={handleSaveType}
                  onCancel={() => setEditingTask(null)}
                  isSaving={isSaving}
                  items={items}
                  titles={titles}
              />
          )}
          <div className="border rounded-md mt-4">
              <Table>
                  <TableHeader><TableRow><TableHead>ID</TableHead><TableHead>名稱</TableHead><TableHead>分類</TableHead><TableHead>所屬陣營</TableHead><TableHead>榮譽</TableHead><TableHead>貨幣</TableHead><TableHead>操作</TableHead></TableRow></TableHeader>
                  <TableBody>
                   {isLoading ? Array.from({ length: 3 }).map((_, i) => <TableRow key={i}><TableCell colSpan={7}><Skeleton className="h-8 w-full" /></TableCell></TableRow>)
                  : taskTypes.map(task => (
                      <TableRow key={task.id}>
                          <TableCell className="font-mono">{task.id}</TableCell>
                          <TableCell className="font-medium">{task.name}</TableCell>
                          <TableCell>{categories.find(c => c.value === task.category)?.label || task.category}</TableCell>
                          <TableCell>{task.factionId === 'all' || !task.factionId ? '通用' : (FACTIONS[task.factionId as keyof typeof FACTIONS]?.name || task.factionId)}</TableCell>
                          <TableCell>{task.honorPoints}</TableCell>
                          <TableCell>{task.currency}</TableCell>
                          <TableCell className="space-x-2">
                              <Button variant="ghost" size="icon" onClick={() => setEditingTask(task)}><Edit className="h-4 w-4"/></Button>
                               <Dialog>
                                  <DialogTrigger asChild><Button variant="ghost" size="icon" className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4"/></Button></DialogTrigger>
                                  <DialogContent>
                                      <DialogHeader><DialogTitle>確認刪除</DialogTitle><DialogDescription>您確定要刪除「{task.name}」這個任務類型嗎？</DialogDescription></DialogHeader>
                                      <DialogFooter>
                                          <DialogClose asChild><Button variant="outline">取消</Button></DialogClose>
                                          <Button variant="destructive" onClick={() => handleSaveType({...task, id: task.id, _delete: true})}>刪除</Button>
                                      </DialogFooter>
                                  </DialogContent>
                              </Dialog>
                          </TableCell>
                      </TableRow>
                  ))}
                  </TableBody>
              </Table>
          </div>
        </div>
    </div>
  );
}
