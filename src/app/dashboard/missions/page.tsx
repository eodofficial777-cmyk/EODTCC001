
'use client';

import * as React from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/hooks/use-toast';
import {
  useUser,
  useFirestore,
  useDoc,
  useMemoFirebase,
} from '@/firebase';
import { doc, getDoc, query as firestoreQuery, collection, where, limit, getDocs } from 'firebase/firestore';
import { FACTIONS } from '@/lib/game-data';
import { submitTask } from '@/app/actions/submit-task';
import { getTasks, TaskFilter } from '@/app/actions/get-tasks';
import { getUserTasks } from '@/app/actions/get-user-tasks';
import { getGameData } from '@/app/actions/get-game-data';
import { Skeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { RefreshCw, Gift, Award, Heart, Shield, Gem, Loader2, ShieldAlert } from 'lucide-react';
import type { TaskType, Title, Item, Task } from '@/lib/types';
import { format } from 'date-fns';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { getCachedGameData, setCachedGameData } from '@/lib/client-cache';


const formSchema = z.object({
  taskCategory: z.string({ required_error: '請選擇一個任務類型' }),
  taskTypeId: z.string({ required_error: '請選擇一個任務' }),
  submissionUrl: z
    .string()
    .url('請輸入有效的網址')
    .startsWith('https://www.plurk.com/p/', '任務網址必須是噗浪的單一噗文網址 (開頭為 https://www.plurk.com/p/)'),
  title: z.string().optional(),
  factionContribution: z.string().optional(),
});

const taskCategoryTranslations: { [key: string]: string } = {
  main: '主線',
  side: '支線',
  special: '特殊',
  general: '一般',
};


function MissionSubmitForm({
  user,
  userData,
  taskTypes,
  allItems,
  allTitles,
  onTaskSubmitted,
}: {
  user: any;
  userData: any;
  taskTypes: TaskType[];
  allItems: Item[];
  allTitles: Title[];
  onTaskSubmitted: () => void;
}) {
  const { toast } = useToast();
  const firestore = useFirestore();

  const [isLocked, setIsLocked] = React.useState(false);
  const [lockMessage, setLockMessage] = React.useState('');

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      submissionUrl: 'https://www.plurk.com/p/',
      title: '',
    },
  });

  const userSubmittedTaskTypeIds = React.useMemo(() => {
    if (!userData?.tasks) return [];
    return userData.tasks.map((t: any) => t.taskTypeId);
  }, [userData?.tasks]);

  // ★ 新增：計算已提交的互斥群組 ID
  const submittedExclusiveGroupIds = React.useMemo(() => {
    if (!userData?.tasks || !taskTypes) return new Set<string>();
    const groups = new Set<string>();
    userData.tasks.forEach((t: any) => {
        const taskType = taskTypes.find(tt => tt.id === t.taskTypeId);
        if (taskType?.exclusiveGroupId) {
            groups.add(taskType.exclusiveGroupId);
        }
    });
    return groups;
  }, [userData?.tasks, taskTypes]);

  React.useEffect(() => {
    if (!firestore) return;

    async function checkLockStatus() {
        // A. Check manual lock
        const settingsDocRef = doc(firestore, 'system_settings', 'general');
        const settingsSnap = await getDoc(settingsDocRef);
        if (settingsSnap.exists() && settingsSnap.data().isMissionSubmissionLocked) {
            setIsLocked(true);
            setLockMessage(settingsSnap.data().lockReason || '任務提交功能目前已關閉。');
            return;
        }

        // B. Check for active battles
        const q = firestoreQuery(collection(firestore, 'combatEncounters'), where('status', '==', 'active'), limit(1));
        const snap = await getDocs(q);
        if (!snap.empty) {
            setIsLocked(true);
            setLockMessage('⚠️ 共鬥進行中，任務中心暫停開放！請前往戰場支援！');
        } else {
            setIsLocked(false);
            setLockMessage('');
        }
    }
    checkLockStatus();
  }, [firestore]);


  const taskCategories = React.useMemo(() => {
    if (!taskTypes) return [];
    const categories = new Set(taskTypes.map(t => t.category));
    return Array.from(categories);
  }, [taskTypes]);

  const selectedCategory = useWatch({
    control: form.control,
    name: 'taskCategory',
  });

  const filteredTasks = React.useMemo(() => {
    if (!selectedCategory || !taskTypes) return [];
    const userFaction = userData?.factionId;
    
    return taskTypes.filter(t => {
        // 先篩分類
        if (t.category !== selectedCategory) return false;
        // 再篩陣營：通用(all/undefined) 或與玩家相同陣營
        const taskFaction = t.factionId || 'all';
        if (taskFaction === 'all') return true;
        return taskFaction === userFaction;
    });
  }, [selectedCategory, taskTypes, userData?.factionId]);

  const selectedTaskTypeId = useWatch({
    control: form.control,
    name: 'taskTypeId',
  });

  const selectedTaskType = taskTypes.find(t => t.id === selectedTaskTypeId);
  
  const titleAwardedName = React.useMemo(() => {
      if (!selectedTaskType?.titleAwarded || !allTitles) return null;
      return allTitles.find(t => t.id === selectedTaskType.titleAwarded)?.name;
  }, [selectedTaskType, allTitles]);

  const itemAwardedNames = React.useMemo(() => {
    if (!selectedTaskType || !allItems) return [];
    const allItemIds = [
        ...(selectedTaskType.itemsAwarded || []),
        ...(selectedTaskType.itemAwarded && !selectedTaskType.itemsAwarded?.includes(selectedTaskType.itemAwarded) ? [selectedTaskType.itemAwarded] : []),
    ];
    return allItemIds.map(id => allItems.find(i => i.id === id)?.name).filter(Boolean) as string[];
  }, [selectedTaskType, allItems]);


  React.useEffect(() => {
    if (form.getValues('taskCategory')) {
      form.setValue('taskTypeId', '');
    }
  }, [selectedCategory, form]);

  // 定義遺漏的變數
  const isWanderer = userData?.factionId === 'wanderer';
  const isSubmitting = form.formState.isSubmitting;

  const onSubmit = async (values: z.infer<typeof formSchema>) => {
    if (!user || !userData) {
      toast({
        variant: 'destructive',
        title: '錯誤',
        description: '您必須登入才能提交任務。',
      });
      return;
    }

    if (isWanderer && selectedTaskType && selectedTaskType.honorPoints > 0 && !values.factionContribution) {
      form.setError('factionContribution', {
        message: '身為流浪者，請選擇要貢獻的對象。',
      });
      return;
    }

    try {
      const result = await submitTask({
        userId: user.uid,
        userName: userData.roleName,
        userFactionId: userData.factionId,
        taskTypeId: values.taskTypeId,
        submissionUrl: values.submissionUrl,
        title: values.title,
        factionContribution: values.factionContribution as any,
      });

      if (result.error) {
        throw new Error(result.error);
      }

      toast({
        title: '提交成功！',
        description: '您的任務已提交。',
      });
      form.reset({
        submissionUrl: 'https://www.plurk.com/p/',
        title: '',
        taskCategory: '',
        taskTypeId: '',
        factionContribution: undefined
      });
      onTaskSubmitted();
    } catch (error: any) {
      toast({
        variant: 'destructive',
        title: '提交失敗',
        description: error.message || '發生未知錯誤，請稍後再試。',
      });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-headline">提交新任務</CardTitle>
        <CardDescription>
          提交您的創作以獲得榮譽點與貨幣。
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLocked && (
            <Alert variant="destructive" className="mb-4">
                <ShieldAlert className="h-4 w-4" />
                <AlertTitle>任務中心已鎖定</AlertTitle>
                <AlertDescription>{lockMessage}</AlertDescription>
            </Alert>
        )}
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            <div className="grid grid-cols-1 gap-4">
              <FormField
                control={form.control}
                name="taskCategory"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>任務類型</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value} disabled={isLocked}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="選擇任務類型" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {taskCategories.map((category) => (
                          <SelectItem key={category} value={category}>
                            {taskCategoryTranslations[category] || category}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="taskTypeId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>任務名稱</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value} disabled={!selectedCategory || isLocked}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="選擇任務" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {filteredTasks.map((task) => (
                          <SelectItem
                          key={task.id}
                          value={task.id}
                          disabled={
                              (task.singleSubmission && userSubmittedTaskTypeIds.includes(task.id)) ||
                              (!!task.exclusiveGroupId && submittedExclusiveGroupIds.has(task.exclusiveGroupId))
                          }
                      >
                          {task.name}
                          {task.singleSubmission && userSubmittedTaskTypeIds.includes(task.id) && ' (已完成)'}
                          {task.exclusiveGroupId && submittedExclusiveGroupIds.has(task.exclusiveGroupId) && 
                              !userSubmittedTaskTypeIds.includes(task.id) && ' (同組已提交)'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {selectedTaskType && (
              <Card className="bg-muted/50 p-4 space-y-3">
                <p className="text-sm text-muted-foreground">{selectedTaskType.description}</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  <div className="flex items-center gap-2"><Shield className="h-4 w-4 text-primary" /> 榮譽點: {selectedTaskType.honorPoints}</div>
                  <div className="flex items-center gap-2"><Gem className="h-4 w-4 text-primary" /> 貨幣: {selectedTaskType.currency}</div>
                  {titleAwardedName && <div className="flex items-center gap-2"><Award className="h-4 w-4 text-primary" /> 稱號: {selectedTaskType.hideTitleAward ? '???' : titleAwardedName}</div>}
                  {itemAwardedNames.length > 0 && (
                    <div className="flex items-center gap-2">
                        <Gift className="h-4 w-4 text-primary" /> 
                        物品: {selectedTaskType?.hideItemAward ? '???' : itemAwardedNames.join('、')}
                    </div>
                  )}
                </div>
              </Card>
            )}

            {isWanderer && selectedTaskType && selectedTaskType.honorPoints > 0 && (
              <FormField
                control={form.control}
                name="factionContribution"
                render={({ field }) => (
                  <FormItem className="space-y-3">
                    <FormLabel>陣營貢獻（流浪者限定）</FormLabel>
                    <FormControl>
                      <RadioGroup
                        onValueChange={field.onChange}
                        defaultValue={field.value}
                        className="flex flex-col space-y-1"
                        disabled={isLocked}
                      >
                        <FormItem className="flex items-center space-x-3 space-y-0">
                          <FormControl>
                            <RadioGroupItem value="yelu" />
                          </FormControl>
                          <FormLabel className="font-normal">貢獻給 夜鷺</FormLabel>
                        </FormItem>
                        <FormItem className="flex items-center space-x-3 space-y-0">
                          <FormControl>
                            <RadioGroupItem value="association" />
                          </FormControl>
                          <FormLabel className="font-normal">貢獻給 協會</FormLabel>
                        </FormItem>
                        <FormItem className="flex items-center space-x-3 space-y-0">
                          <FormControl>
                            <RadioGroupItem value="none" />
                          </FormControl>
                          <FormLabel className="font-normal">僅為自己增加榮譽點</FormLabel>
                        </FormItem>
                      </RadioGroup>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>任務標題 (選填)</FormLabel>
                  <FormControl>
                    <Input placeholder="為您的作品取一個標題" {...field} value={field.value ?? ''} disabled={isLocked} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="submissionUrl"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>任務噗浪網址</FormLabel>
                  <FormControl>
                    <Input placeholder="https://www.plurk.com/p/..." {...field} disabled={isLocked} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <Button type="submit" className="w-full" disabled={isSubmitting || isLocked}>
              {isLocked ? '暫停提交' : isSubmitting ? '提交中...' : '提交審核'}
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}

function AllSubmissionsFeed({ taskTypes }: { taskTypes: TaskType[] }) {
  const { toast } = useToast();
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [filters, setFilters] = React.useState<TaskFilter>({});
  const [isLoading, setIsLoading] = React.useState(true);
  const [isLoadingMore, setIsLoadingMore] = React.useState(false);
  const [lastVisible, setLastVisible] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState(true);

  const fetchTasks = React.useCallback(async (newFilters?: TaskFilter, loadMore = false) => {
    if (!loadMore) {
      setIsLoading(true);
      setTasks([]);
      setLastVisible(null);
      setHasMore(true);
    } else {
      setIsLoadingMore(true);
    }
    
    const currentFilters = newFilters !== undefined ? newFilters : filters;

    try {
      const result = await getTasks({
        filters: currentFilters,
        limit: 20,
        lastVisibleId: loadMore ? lastVisible : null,
      });

      if (result.error) throw new Error(result.error);

      setTasks(prev => loadMore ? [...prev, ...result.tasks] : result.tasks);
      setLastVisible(result.lastDocId);
      setHasMore(result.tasks.length === 20);

    } catch (error: any) {
       toast({ variant: 'destructive', title: '讀取任務失敗', description: error.message });
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [filters, lastVisible, toast]);

  React.useEffect(() => {
    fetchTasks();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFilterChange = (key: keyof TaskFilter, value: string) => {
    const newFilters = { ...filters, [key]: value === 'all' ? undefined : value };
    setFilters(newFilters);
    fetchTasks(newFilters, false);
  };
  
  const getFactionBadge = (factionId: string) => {
    const faction = FACTIONS[factionId as keyof typeof FACTIONS];
    if (!faction) return null;
    return <Badge style={{ backgroundColor: faction.color, color: 'white' }}>{faction.name}</Badge>;
  };

  const getTaskInfo = (taskTypeId: string) => {
    const task = taskTypes.find(t => t.id === taskTypeId);
    return { name: task?.name || taskTypeId, category: task?.category || 'N/A' };
  };

  const taskCategories = React.useMemo(() => {
    if (!taskTypes) return [];
    return Array.from(new Set(taskTypes.map(t => t.category)));
  }, [taskTypes]);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
                <CardTitle className="font-headline">所有任務</CardTitle>
                <CardDescription>看看大家的創作吧</CardDescription>
            </div>
            <Button variant="ghost" size="icon" onClick={() => fetchTasks(filters, false)} disabled={isLoading || isLoadingMore}>
              <RefreshCw className={`h-4 w-4 ${isLoading || isLoadingMore ? 'animate-spin' : ''}`} />
            </Button>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 pt-4">
            <Select onValueChange={(value) => handleFilterChange('category', value)}>
                <SelectTrigger className="w-full sm:w-[180px]">
                    <SelectValue placeholder="所有任務類型" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">所有任務類型</SelectItem>
                    {taskCategories.map(cat => <SelectItem key={cat} value={cat}>{taskCategoryTranslations[cat] || cat}</SelectItem>)}
                </SelectContent>
            </Select>
            <Select onValueChange={(value) => handleFilterChange('factionId', value)}>
                <SelectTrigger className="w-full sm:w-[180px]">
                    <SelectValue placeholder="所有陣營" />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value="all">所有陣營</SelectItem>
                    {Object.values(FACTIONS).map(f => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                </SelectContent>
            </Select>
        </div>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-[40rem]">
           <Table>
            <TableHeader>
                <TableRow>
                    <TableHead>標題</TableHead>
                    <TableHead>類型</TableHead>
                    <TableHead>名稱</TableHead>
                    <TableHead>提交者</TableHead>
                    <TableHead>陣營</TableHead>
                </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && Array.from({ length: 10 }).map((_, i) => 
                <TableRow key={i}><TableCell colSpan={5}><Skeleton className="h-8 w-full" /></TableCell></TableRow>
              )}
              {!isLoading && tasks.map((task) => {
                const { name, category } = getTaskInfo(task.taskTypeId);
                return (
                  <TableRow key={task.id}>
                    <TableCell>
                      <Link href={task.submissionUrl} target="_blank" className="font-medium hover:underline">
                        {task.title || '作品連結'}
                      </Link>
                      {task.submissionDate && (
                        <div className="text-xs text-muted-foreground mt-1">
                          {format(new Date(task.submissionDate), 'yyyy/MM/dd HH:mm')}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>{taskCategoryTranslations[category] || category}</TableCell>
                    <TableCell>{name}</TableCell>
                    <TableCell>{task.userName}</TableCell>
                    <TableCell>{getFactionBadge(task.userFactionId)}</TableCell>
                  </TableRow>
                );
              })}
              {!isLoading && tasks.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center h-24 text-muted-foreground">目前沒有人提交任務。</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </ScrollArea>
      </CardContent>
       {hasMore && (
          <CardFooter className="justify-center">
            <Button onClick={() => fetchTasks(filters, true)} disabled={isLoadingMore}>
              {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/>載入中...</> : '載入更多'}
            </Button>
          </CardFooter>
        )}
    </Card>
  );
}

function UserSubmissionsHistory({ userId, taskTypes, refreshTrigger }: { userId: string, taskTypes: TaskType[], refreshTrigger: number }) {
  const { toast } = useToast();
  const [userTasks, setUserTasks] = React.useState<any[] | null>(null);
  const [isLoading, setIsLoading] = React.useState(true);

  React.useEffect(() => {
    const loadUserTasks = async () => {
      if (!userId) return;
      setIsLoading(true);
      try {
        const result = await getUserTasks(userId);
        if (result.error) {
          throw new Error(result.error);
        }
        setUserTasks(result.tasks || []);
      } catch (error: any) {
        toast({
          variant: 'destructive',
          title: '載入您的任務失敗',
          description: error.message,
        });
        setUserTasks([]);
      } finally {
        setIsLoading(false);
      }
    };

    loadUserTasks();
  }, [userId, toast, refreshTrigger]);

  const getTaskName = (taskTypeId: string) => {
    if (!taskTypes) return taskTypeId;
    return taskTypes.find(t => t.id === taskTypeId)?.name || taskTypeId;
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'approved': return <Badge variant="secondary" className="bg-green-600 text-white">已通過</Badge>;
      case 'rejected': return <Badge variant="destructive">未通過</Badge>;
      case 'revoked': return <Badge variant="destructive" className="bg-zinc-500">已撤回</Badge>;
      default: return <Badge variant="outline">審核中</Badge>;
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="font-headline">我的提交紀錄</CardTitle>
        <CardDescription>您最近提交的任務列表。</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>標題</TableHead>
                <TableHead>類型</TableHead>
                <TableHead>獎勵</TableHead>
                <TableHead>狀態</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && Array.from({ length: 3 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={4}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))}
              {userTasks && userTasks.map((task) => (
                <TableRow key={task.id}>
                  <TableCell>
                    <Link href={task.submissionUrl} target="_blank" className="font-medium hover:underline">
                      {task.title || '作品連結'}
                    </Link>
                  </TableCell>
                  <TableCell>{getTaskName(task.taskTypeId)}</TableCell>
                  <TableCell className="font-mono whitespace-nowrap">
                    +{task.honorPointsAwarded} 榮譽 / +{task.currencyAwarded} 貨幣
                  </TableCell>
                  <TableCell>
                    {getStatusBadge(task.status)}
                    {task.status === 'rejected' && task.adminComment && (
                        <p className="text-xs text-red-400 mt-1">原因：{task.adminComment}</p>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!isLoading && userTasks?.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-center text-muted-foreground py-8">
                    您尚未提交任何任務。
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <div className="text-xs text-muted-foreground text-center mt-2">
          僅顯示最近 20 筆提交紀錄
        </div>
      </CardContent>
    </Card>
  );
}

export default function MissionsPage() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const userDocRef = useMemoFirebase(
    () => (user ? doc(firestore, `users/${user.uid}`) : null),
    [user, firestore]
  );
  const { data: userData, isLoading: isUserDataLoading, mutate: mutateUser } = useDoc(userDocRef);

  const [staticData, setStaticData] = React.useState<{taskTypes: TaskType[], items: Item[], titles: Title[]} | null>(null);
  const [isStaticDataLoading, setIsStaticDataLoading] = React.useState(true);
  const [refreshTrigger, setRefreshTrigger] = React.useState(0);
  
  const { toast } = useToast();

  React.useEffect(() => {
    async function fetchStaticData() {
        setIsStaticDataLoading(true);
        const cached = getCachedGameData();
        if (cached) {
            setStaticData({ taskTypes: cached.taskTypes, items: cached.items, titles: cached.titles });
            setIsStaticDataLoading(false);
            return;
        }
        
        const { data, error } = await getGameData();
        if (error) {
            toast({ variant: 'destructive', title: '錯誤', description: `無法載入遊戲資料: ${error}`});
        } else if (data) {
            const fetchedData = { taskTypes: data.taskTypes, items: data.items, titles: data.titles };
            setStaticData(fetchedData);
            setCachedGameData(data);
        }
        setIsStaticDataLoading(false);
    }
    fetchStaticData();
  }, [toast]);


  const handleTaskSubmitted = () => {
    mutateUser();
    setRefreshTrigger(t => t + 1);
  };

  const isLoading = isUserLoading || isUserDataLoading || isStaticDataLoading;

  return (
    <div className="w-full">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-1 flex flex-col gap-6">
                {isLoading ? (
                <Card>
                    <CardHeader><Skeleton className="h-8 w-1/2" /></CardHeader>
                    <CardContent className="space-y-4">
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    <Skeleton className="h-10 w-full" />
                    </CardContent>
                </Card>
                ) : user && userData && staticData ? (
                <MissionSubmitForm 
                    user={user} 
                    userData={userData} 
                    taskTypes={staticData.taskTypes}
                    allItems={staticData.items}
                    allTitles={staticData.titles}
                    onTaskSubmitted={handleTaskSubmitted} 
                />
                ) : (
                <Card>
                    <CardHeader>
                    <CardTitle>請先登入</CardTitle>
                    </CardHeader>
                    <CardContent>
                    <p>您必須登入才能提交任務。</p>
                    </CardContent>
                </Card>
                )}
            </div>
            <div className="lg:col-span-2">
                <AllSubmissionsFeed
                  taskTypes={staticData?.taskTypes || []}
                />
            </div>
            <div className="lg:col-span-3">
                {user && staticData && <UserSubmissionsHistory userId={user.uid} taskTypes={staticData.taskTypes} refreshTrigger={refreshTrigger} />}
            </div>
        </div>
    </div>
  );
}
