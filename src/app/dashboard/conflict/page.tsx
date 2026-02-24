'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { RefreshCw, Trophy } from 'lucide-react';
import { getConflictData, ConflictData } from '@/app/actions/get-conflict-data';
import { getArchivedSeasons } from '@/app/actions/get-archived-seasons';
import type { ArchivedSeason } from '@/lib/types';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import FactionScoreLog from './FactionScoreLog';


const CACHE_KEY = 'conflict_page_data';
const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

function FactionDisplay({ factionData, totalScore }: { factionData: any; totalScore: number }) {
    if (!factionData) return null;
    const factionInfo = FACTIONS[factionData.id as keyof typeof FACTIONS];

    return (
        <div className="flex flex-col items-center gap-2">
            <h3 className="text-2xl font-bold font-headline" style={{ color: factionInfo.color }}>
                {factionInfo.name}
            </h3>
            <p>活躍人數：{factionData.activePlayers}</p>
            <p>陣營加權：x{factionData.weight.toFixed(2)}</p>
            <div 
                className="w-full text-center text-2xl font-bold py-2 rounded"
                style={{ backgroundColor: `${factionInfo.color}33`}}
            >
                {Math.round(factionData.weightedScore).toLocaleString()}
            </div>
        </div>
    )
}

export default function ConflictPage() {
  const [data, setData] = useState<ConflictData | null>(null);
  const [archivedSeasons, setArchivedSeasons] = useState<ArchivedSeason[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logRefreshKey, setLogRefreshKey] = useState(0);

  const fetchData = useCallback(async (forceRefresh = false) => {
    setIsLoading(true);
    setError(null);

    if (forceRefresh) {
        try {
            localStorage.removeItem('faction_score_log_yelu');
            localStorage.removeItem('faction_score_log_yelu_time');
            localStorage.removeItem('faction_score_log_association');
            localStorage.removeItem('faction_score_log_association_time');
        } catch (e) {
            // ignore
        }
    }

    // 1. Check for cached data if not forcing a refresh
    if (!forceRefresh) {
        try {
            const cachedItem = localStorage.getItem(CACHE_KEY);
            if (cachedItem) {
                const { timestamp, conflictData, seasonsData } = JSON.parse(cachedItem);
                if (Date.now() - timestamp < CACHE_TTL) {
                    setData(conflictData);
                    setArchivedSeasons(seasonsData);
                    setIsLoading(false);
                    return; // Use cached data
                }
            }
        } catch (e) {
            console.warn("Failed to read from cache", e);
        }
    }
    
    // 2. Fetch from server if cache is invalid or refresh is forced
    try {
      const [conflictResult, archiveResult] = await Promise.all([
        getConflictData(),
        getArchivedSeasons()
      ]);
      
      if (conflictResult.error) throw new Error(conflictResult.error);
      if (archiveResult.error) throw new Error(archiveResult.error);

      const conflictData = conflictResult.data || null;
      const seasonsData = archiveResult.seasons || [];

      setData(conflictData);
      setArchivedSeasons(seasonsData);

      // 3. Save to cache
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
            timestamp: Date.now(),
            conflictData,
            seasonsData,
        }));
      } catch (e) {
        console.warn("Failed to write to cache", e);
      }

      if (forceRefresh) {
          setLogRefreshKey(prev => prev + 1);
      }

    } catch (e: any) {
      setError(e.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const yelu = data?.yelu;
  const association = data?.association;
  const totalWeightedScore = (yelu?.weightedScore ?? 0) + (association?.weightedScore ?? 0);
  const yeluPercentage = totalWeightedScore > 0 ? (yelu?.weightedScore ?? 0) / totalWeightedScore * 100 : 50;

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
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle className="font-headline text-3xl">陣營發展情形</CardTitle>
            <div className="flex items-center gap-4">
                <Button onClick={() => fetchData(true)} variant="ghost" size="icon" disabled={isLoading}>
                    <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
                </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-8">
            {isLoading ? (
                <div className="space-y-4">
                    <Skeleton className="h-24 w-full"/>
                    <Skeleton className="h-10 w-full"/>
                    <Skeleton className="h-8 w-3/4 mx-auto"/>
                </div>
            ) : error ? (
                <div className="text-center text-destructive">{error}</div>
            ) : data && yelu && association ? (
            <>
                <div className="grid grid-cols-2 gap-8">
                    <FactionDisplay factionData={yelu} totalScore={totalWeightedScore}/>
                    <FactionDisplay factionData={association} totalScore={totalWeightedScore}/>
                </div>

                <div className="w-full bg-muted rounded-full h-8 flex overflow-hidden border border-border">
                    <div 
                        className="h-full flex items-center justify-start pl-4" 
                        style={{ width: `${yeluPercentage}%`, backgroundColor: FACTIONS.yelu.color, transition: 'width 0.5s ease-in-out' }}
                    >
                    </div>
                     <div 
                        className="h-full flex items-center justify-end pr-4" 
                        style={{ width: `${100 - yeluPercentage}%`, backgroundColor: FACTIONS.association.color, transition: 'width 0.5s ease-in-out' }}
                    >
                    </div>
                </div>

                 <div className="text-center bg-black/30 p-4 rounded-md text-sm text-muted-foreground">
                    <p className="font-mono font-bold text-foreground">加權分數 = 該陣營累計榮譽點 × (總活躍人數) ÷ 該陣營活躍人數</p>
                    <p className="mt-1">說明：人數較少的陣營將獲得較高的積分加權，以平衡戰局。活躍人數指當期繳交過任務的玩家。</p>
                </div>
                <p className="text-xs text-muted-foreground text-center mt-2">
                    資料每 15 分鐘自動更新，點擊右上角重新整理可取得最新資料
                </p>
            </>
            ) : (
                 <div className="text-center text-muted-foreground py-10">暫無資料</div>
            )}


            <div>
                <h4 className="font-headline text-xl mb-4 text-center">過往月度紀錄</h4>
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
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {archivedSeasons.map(season => {
                        const archivedDate = new Date(season.archivedAt);
                        
                        return (
                          <TableRow key={season.id}>
                            <TableCell>{!isNaN(archivedDate.getTime()) ? archivedDate.toLocaleDateString() : 'N/A'}</TableCell>
                            <TableCell>{(season.yelu?.finalScore ?? 0).toLocaleString()}</TableCell>
                            <TableCell>{(season.association?.finalScore ?? 0).toLocaleString()}</TableCell>
                            <TableCell className="text-center">{getWinnerBadge(season)}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                ) : (
                  <div className="text-center text-muted-foreground py-12">
                    <Trophy className="mx-auto h-8 w-8 mb-2" />
                    沒有過往月度紀錄
                  </div>
                )}
                </div>
            </div>

            <div className="mt-8">
                <h4 className="font-headline text-xl mb-4 text-center">陣營貢獻紀錄 (公平性驗證)</h4>
                <p className="text-center text-muted-foreground text-sm mb-4">此處顯示各陣營成員的任務貢獻紀錄以確保透明度。</p>
                <Tabs defaultValue="yelu" className="w-full">
                    <TabsList className="grid w-full grid-cols-2">
                        <TabsTrigger value="yelu">夜鷺</TabsTrigger>
                        <TabsTrigger value="association">協會</TabsTrigger>
                    </TabsList>
                    <TabsContent value="yelu" className="mt-4">
                        <FactionScoreLog factionId="yelu" forceRefreshKey={logRefreshKey} />
                    </TabsContent>
                    <TabsContent value="association" className="mt-4">
                        <FactionScoreLog factionId="association" forceRefreshKey={logRefreshKey} />
                    </TabsContent>
                </Tabs>
            </div>
        </CardContent>
      </Card>
    </div>
  );
}