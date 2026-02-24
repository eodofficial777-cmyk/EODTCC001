'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Image from 'next/image';
import Link from 'next/link';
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { FACTIONS, RACES } from '@/lib/game-data';
import { getRosterData } from '@/app/actions/get-roster-data';
import { getGameData } from '@/app/actions/get-game-data';
import type { User, Title } from '@/lib/types';
import { RefreshCw, Terminal, Crown, Shield, User as UserIcon, WandSparkles, Bird, Users } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

const ROSTER_CACHE_KEY = 'roster_data_cache';
const ROSTER_CACHE_TIME_KEY = 'roster_data_time';
const ROSTER_TTL = 1000 * 60 * 60; // 1 小時

function CharacterCard({ user, titlesById }: { user: User; titlesById: Map<string, Title> }) {
  const race = RACES[user.raceId as keyof typeof RACES];
  const titleId = user.titles?.[0];
  const titleName = titleId ? titlesById.get(titleId)?.name || '無' : '無';
  const faction = FACTIONS[user.factionId as keyof typeof FACTIONS];

  return (
    <Card className="overflow-hidden">
      <div className="flex">
        <Dialog>
          <DialogTrigger asChild>
            <div className="relative h-32 w-32 flex-shrink-0 cursor-pointer aspect-square">
              <Image
                src={user.avatarUrl}
                alt={user.roleName}
                fill
                className="object-cover transition-transform duration-300 hover:scale-110"
              />
            </div>
          </DialogTrigger>
          <DialogContent className="max-w-3xl p-0">
            <DialogHeader className="p-4">
              <DialogTitle>{user.roleName} 的角色卡</DialogTitle>
            </DialogHeader>
            <div className="relative aspect-[3/4] w-full">
              <Image
                src={user.characterSheetUrl}
                alt={`${user.roleName} character sheet`}
                fill
                className="object-contain"
              />
            </div>
          </DialogContent>
        </Dialog>
        <CardContent className="flex flex-1 flex-col justify-center p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold font-headline truncate">{user.roleName}</h3>
            {faction && <Badge style={{ backgroundColor: faction.color, color: 'white' }}>{faction.name}</Badge>}
          </div>
          <p className="text-xs text-muted-foreground mt-1">#{user.characterId?.toString().padStart(3, '0')}</p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mt-2">
            <div className="flex items-center gap-1"><span>{race?.name || user.raceId}</span></div>
            <Badge variant="outline">{titleName}</Badge>
          </div>
          <div className="flex items-center justify-between text-sm mt-3">
            <Link href={user.plurkInfo} target="_blank" rel="noopener noreferrer">
              <Button variant="link" className="p-0 h-auto text-xs">
                噗浪
              </Button>
            </Link>
            <Badge variant="outline" className="font-mono flex items-center gap-1">
              <Shield className="h-3 w-3" />
              {user.honorPoints.toLocaleString()}
            </Badge>
          </div>
        </CardContent>
      </div>
    </Card>
  );
}

function CharacterGrid({ users, titlesById }: { users: User[] | undefined, titlesById: Map<string, Title> }) {
  if (!users || users.length === 0) {
    return (
      <div className="text-center py-16 text-muted-foreground">
        <p>該分類目前沒有任何角色。</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
      {users.map((user) => (
        <CharacterCard key={user.id} user={user} titlesById={titlesById} />
      ))}
    </div>
  );
}

export default function RosterPage() {
  const { toast } = useToast();
  const [allUsers, setAllUsers] = useState<User[] | null>(null);
  const [rosterData, setRosterData] = useState<Record<string, User[]> | null>(null);
  const [allTitles, setAllTitles] = useState<Title[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  const titlesById = useMemo(() => {
    if (!allTitles) return new Map<string, Title>();
    return new Map(allTitles.map(title => [title.id, title]));
  }, [allTitles]);

  const fetchData = useCallback(async (forceRefresh = false) => {
    setIsLoading(true);
    setError(null);

    if (!forceRefresh) {
      try {
        const cachedTime = localStorage.getItem(ROSTER_CACHE_TIME_KEY);
        const cachedData = localStorage.getItem(ROSTER_CACHE_KEY);
        if (cachedData && cachedTime && (Date.now() - parseInt(cachedTime)) < ROSTER_TTL) {
          const parsed = JSON.parse(cachedData);
          setAllUsers(parsed.allUsers);
          setRosterData(parsed.rosterByFaction);
          setAllTitles(parsed.titles);
          setIsLoading(false);
          return;
        }
      } catch (e) {
        console.warn('Failed to read roster cache:', e);
      }
    }

    try {
      const [rosterResult, gameDataResult] = await Promise.all([
        getRosterData(),
        getGameData(),
      ]);

      if (rosterResult.error) throw new Error(rosterResult.error);
      if (gameDataResult.error) throw new Error(gameDataResult.error);

      setAllUsers(rosterResult.allUsers || []);
      setRosterData(rosterResult.rosterByFaction || {});
      setAllTitles(gameDataResult.data?.titles || []);
      
      try {
        const cachePayload = {
          allUsers: rosterResult.allUsers || [],
          rosterByFaction: rosterResult.rosterByFaction || {},
          titles: gameDataResult.data?.titles || [],
        };
        localStorage.setItem(ROSTER_CACHE_KEY, JSON.stringify(cachePayload));
        localStorage.setItem(ROSTER_CACHE_TIME_KEY, Date.now().toString());
      } catch (e) {
        console.warn('Failed to write roster cache:', e);
      }

    } catch (e: any) {
      setError(e.message);
      toast({ variant: 'destructive', title: '資料載入失敗', description: e.message });
    } finally {
      setIsLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const factionTabs = [
    { id: 'all', name: '全體' },
    ...Object.values(FACTIONS).filter(f => f.id !== 'common')
  ];

  return (
    <div className="w-full">
      <div className="flex justify-between items-center mb-4">
        <div>
          <CardTitle className="font-headline">角色名冊</CardTitle>
          <CardDescription>
            搜尋和篩選所有已批准的角色。資料每一小時更新一次。
          </CardDescription>
        </div>
        <Button onClick={() => fetchData(true)} variant="ghost" size="icon" disabled={isLoading}>
            <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
        </Button>
      </div>
     
      {error && (
          <Alert variant="destructive" className="mb-4">
              <Terminal className="h-4 w-4" />
              <AlertTitle>讀取失敗</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
          </Alert>
      )}

      {!error && (
      <Tabs defaultValue="all" className="w-full">
        <TabsList className="flex flex-wrap h-auto sm:grid sm:h-10 sm:w-full sm:grid-cols-4">
          {factionTabs.map((faction) => (
            <TabsTrigger key={faction.id} value={faction.id} className="flex-grow">
              {faction.name}
            </TabsTrigger>
          ))}
        </TabsList>

        {isLoading ? (
          <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
              {Array.from({ length: 9 }).map((_, i) => (
                <div key={i} className="flex gap-4 p-4 border rounded-lg">
                  <Skeleton className="h-24 w-24 rounded-lg" />
                  <div className="space-y-2 flex-1">
                    <Skeleton className="h-5 w-3/4" />
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-4 w-1/3" />
                  </div>
                </div>
              ))}
          </div>
        ) : (
          <>
            <TabsContent value="all" className="mt-6">
              <CharacterGrid users={allUsers || []} titlesById={titlesById} />
            </TabsContent>
            {Object.values(FACTIONS).filter(f => f.id !== 'common').map((faction) => (
              <TabsContent key={faction.id} value={faction.id} className="mt-6">
                <CharacterGrid users={rosterData?.[faction.id]} titlesById={titlesById} />
              </TabsContent>
            ))}
          </>
        )}
      </Tabs>
      )}
  </div>
  );
}
