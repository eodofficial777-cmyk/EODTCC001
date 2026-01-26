'use client';

import { useState, useCallback, useEffect } from 'react';
import { getFactionScoreLogs, type FactionLog } from '@/app/actions/getFactionScoreLogs';
import { useToast } from '@/hooks/use-toast';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Loader2 } from 'lucide-react';
import { format } from 'date-fns';

interface FactionScoreLogProps {
  factionId: 'yelu' | 'association';
}

export default function FactionScoreLog({ factionId }: FactionScoreLogProps) {
  const { toast } = useToast();
  const [logs, setLogs] = useState<FactionLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [lastVisibleId, setLastVisibleId] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);

  const fetchLogs = useCallback(async (loadMore = false) => {
    if (!loadMore) {
      setIsLoading(true);
      setLogs([]);
      setLastVisibleId(null);
      setHasMore(true);
    } else {
      setIsLoadingMore(true);
    }

    try {
      const result = await getFactionScoreLogs({
        factionId,
        limit: 10,
        lastVisibleId: loadMore ? lastVisibleId : null,
      });

      if (result.error) throw new Error(result.error);
      
      const newLogs = result.logs;
      setLogs(prev => loadMore ? [...prev, ...newLogs] : newLogs);
      setLastVisibleId(result.lastDocId);
      if (result.lastDocId === null) {
          setHasMore(false);
      }
    } catch (e: any) {
      toast({ variant: 'destructive', title: '讀取紀錄失敗', description: e.message });
      setHasMore(false);
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [factionId, lastVisibleId, toast]);

  useEffect(() => {
    fetchLogs(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factionId]);

  return (
    <div className="space-y-4">
      <div className="border rounded-md">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>時間</TableHead>
              <TableHead>玩家</TableHead>
              <TableHead>貢獻項目</TableHead>
              <TableHead className="text-right">分數變更</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={4}><Skeleton className="h-8 w-full" /></TableCell>
                </TableRow>
              ))
            ) : logs.length > 0 ? (
              logs.map((log) => (
                <TableRow key={log.id}>
                  <TableCell className="text-xs text-muted-foreground">{format(new Date(log.submissionDate), 'yyyy/MM/dd HH:mm')}</TableCell>
                  <TableCell>{log.userName}</TableCell>
                  <TableCell>{log.taskName}</TableCell>
                  <TableCell className="text-right font-mono text-green-400">+{log.honorPointsAwarded}</TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={4} className="h-24 text-center text-muted-foreground">
                  沒有貢獻紀錄
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {hasMore && !isLoading && (
        <div className="flex justify-center">
          <Button onClick={() => fetchLogs(true)} disabled={isLoadingMore} variant="outline">
            {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
          </Button>
        </div>
      )}
    </div>
  );
}
