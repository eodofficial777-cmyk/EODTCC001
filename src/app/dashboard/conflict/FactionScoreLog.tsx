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
  forceRefreshKey?: number;
}

const LOG_CACHE_PREFIX = 'faction_score_log_';
const LOG_CACHE_TTL = 15 * 60 * 1000;

export default function FactionScoreLog({ factionId, forceRefreshKey }: FactionScoreLogProps) {
  const { toast } = useToast();
  const [logs, setLogs] = useState<FactionLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [lastVisibleId, setLastVisibleId] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);

  const CACHE_KEY = `${LOG_CACHE_PREFIX}${factionId}`;
  const CACHE_TIME_KEY = `${LOG_CACHE_PREFIX}${factionId}_time`;

  const fetchLogs = useCallback(async (
    loadMore = false,
    cursorId: string | null = null
  ) => {
    if (!loadMore) {
      setIsLoading(true);
    } else {
      setIsLoadingMore(true);
    }

    try {
      const result = await getFactionScoreLogs({
        factionId,
        limit: 10,
        lastVisibleId: loadMore ? cursorId : null,
      });

      if (result.error) throw new Error(result.error);

      const newLogs = result.logs;

      if (loadMore) {
        setLogs(prev => [...prev, ...newLogs]);
      } else {
        setLogs(newLogs);
        // 快取第一頁資料 + 分頁游標
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({
            logs: newLogs,
            lastDocId: result.lastDocId,
          }));
          localStorage.setItem(CACHE_TIME_KEY, Date.now().toString());
        } catch (e) {
          console.warn('Failed to write faction log cache', e);
        }
      }

      setLastVisibleId(result.lastDocId);
      setHasMore(result.lastDocId !== null);
    } catch (e: any) {
      toast({ variant: 'destructive', title: '讀取紀錄失敗', description: e.message });
      setHasMore(false);
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [factionId, toast, CACHE_KEY, CACHE_TIME_KEY]);

  useEffect(() => {
    setLogs([]);
    setLastVisibleId(null);
    setHasMore(true);

    // 嘗試讀快取
    try {
      const cachedTime = localStorage.getItem(CACHE_TIME_KEY);
      const cachedData = localStorage.getItem(CACHE_KEY);
      if (cachedData && cachedTime && (Date.now() - parseInt(cachedTime)) < LOG_CACHE_TTL) {
        const parsed = JSON.parse(cachedData);
        setLogs(parsed.logs);
        setLastVisibleId(parsed.lastDocId);
        setHasMore(parsed.lastDocId !== null);
        setIsLoading(false);
        return;
      }
    } catch (e) {
      console.warn('Failed to read faction log cache', e);
    }

    fetchLogs(false);
  }, [factionId, forceRefreshKey, fetchLogs, CACHE_KEY, CACHE_TIME_KEY]);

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
          <Button 
            onClick={() => fetchLogs(true, lastVisibleId)}
            disabled={isLoadingMore} 
            variant="outline"
          >
            {isLoadingMore ? <><Loader2 className="mr-2 h-4 w-4 animate-spin"/> 載入中...</> : '載入更多'}
          </Button>
        </div>
      )}
    </div>
  );
}