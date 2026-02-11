
'use client';

import { useEffect, useState } from 'react';
import { useDatabase } from '@/firebase';
import { ref, onChildAdded, onChildChanged, onChildRemoved, off } from 'firebase/database';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';

interface RtdbBattleMonitorProps {
  battleId: string;
}

export default function RtdbBattleMonitor({ battleId }: RtdbBattleMonitorProps) {
  const database = useDatabase();
  const [participants, setParticipants] = useState<any>({});
  const [monsters, setMonsters] = useState<any>({});

  useEffect(() => {
    if (!database || !battleId) return;

    // --- 玩家狀態監聽 (優化後) ---
    const playersRef = ref(database, `battle_state/${battleId}/participants`);

    const onPlayerAdded = onChildAdded(playersRef, (snapshot) => {
      setParticipants((prev: any) => ({ ...prev, [snapshot.key as string]: snapshot.val() }));
    });

    const onPlayerChanged = onChildChanged(playersRef, (snapshot) => {
      setParticipants((prev: any) => ({ ...prev, [snapshot.key as string]: snapshot.val() }));
    });

    const onPlayerRemoved = onChildRemoved(playersRef, (snapshot) => {
      setParticipants((prev: any) => {
        const newState = { ...prev };
        delete newState[snapshot.key as string];
        return newState;
      });
    });

    // --- 怪物狀態監聽 (優化後) ---
    const monstersRef = ref(database, `battle_state/${battleId}/monsters`);

    const onMonsterAdded = onChildAdded(monstersRef, (snapshot) => {
      setMonsters((prev: any) => ({ ...prev, [snapshot.key as string]: snapshot.val() }));
    });

    const onMonsterChanged = onChildChanged(monstersRef, (snapshot) => {
      setMonsters((prev: any) => ({ ...prev, [snapshot.key as string]: snapshot.val() }));
    });

    const onMonsterRemoved = onChildRemoved(monstersRef, (snapshot) => {
      setMonsters((prev: any) => {
        const newState = { ...prev };
        delete newState[snapshot.key as string];
        return newState;
      });
    });


    return () => {
      // 移除所有監聽器
      off(playersRef);
      off(monstersRef);
    };
  }, [database, battleId]);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>RTDB 即時監控 - 玩家狀態</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User ID</TableHead>
                <TableHead>鎖定</TableHead>
                <TableHead>HP / MaxHP</TableHead>
                <TableHead>狀態</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Object.entries(participants).map(([uid, data]: [string, any]) => (
                <TableRow key={uid}>
                  <TableCell className="font-mono text-xs">{uid.slice(0, 6)}...</TableCell>
                  <TableCell>
                    {data.isLocked ? <Badge variant="destructive">鎖定</Badge> : <Badge variant="outline">準備中</Badge>}
                  </TableCell>
                  <TableCell>
                    <div className="space-y-1 w-[120px]">
                      <div className="flex justify-between text-xs">
                        <span>{data.currentHp}</span>
                        <span className="text-muted-foreground">/ {data.snapshotStats?.maxHp || '-'}</span>
                      </div>
                      <Progress value={(data.currentHp / (data.snapshotStats?.maxHp || 1)) * 100} className="h-2" />
                    </div>
                  </TableCell>
                  <TableCell>
                    {data.currentHp <= 0 ? <span className="text-red-500 font-bold">陣亡</span> : <span className="text-green-500">存活</span>}
                  </TableCell>
                </TableRow>
              ))}
              {Object.keys(participants).length === 0 && <TableRow><TableCell colSpan={4} className="text-center">尚無 RTDB 數據 (無人行動)</TableCell></TableRow>}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>RTDB 即時監控 - 怪物 HP</CardTitle></CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {Object.entries(monsters).map(([monsterId, hp]: [string, any]) => (
              <div key={monsterId} className="p-3 border rounded-md text-center">
                <div className="text-xs text-muted-foreground mb-1">ID: {monsterId}</div>
                <div className="text-xl font-bold text-red-500">{hp}</div>
              </div>
            ))}
             {Object.keys(monsters).length === 0 && <p className="text-sm text-muted-foreground">尚無怪物數據</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
