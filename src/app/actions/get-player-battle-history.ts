'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';

export interface PlayerBattleSummary {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    monsterCount: number;
}

export interface PlayerBattleDetail {
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    monsters: { name: string; factionId: string; originalHp: number }[];
    mySummary: { totalDamage: number; actionCount: number } | null;
    topPlayers: { roleName: string; factionId: string; totalDamage: number }[];
}

export async function getPlayerBattleHistory(): Promise<{ battles?: PlayerBattleSummary[]; error?: string }> {
    try {
        const db = getAdminDb();
        const snapshot = await db.collection('combatEncounters')
            .where('status', 'in', ['ended', 'closed'])
            .orderBy('endTime', 'desc')
            .limit(20)
            .get();

        const battles: PlayerBattleSummary[] = snapshot.docs.map(doc => {
            const data = doc.data() as any;
            return {
                id: doc.id,
                name: data.name || '未命名戰場',
                startTime: data.startTime?.toDate?.().toISOString() || '',
                endTime: data.endTime?.toDate?.().toISOString() || '',
                monsterCount: (data.monsters || []).length,
            };
        });

        return { battles };
    } catch (error: any) {
        console.error('Failed to get player battle history:', error);
        return { error: error.message || '讀取歷史戰場失敗。' };
    }
}

export async function getPlayerBattleDetail(battleId: string, userId: string): Promise<{ detail?: PlayerBattleDetail; error?: string }> {
    try {
        const db = getAdminDb();
        const doc = await db.collection('combatEncounters').doc(battleId).get();
        if (!doc.exists) throw new Error('找不到戰場資料');

        const data = doc.data() as any;
        const damageSummary = data.damageSummary || {};
        const mySummary = damageSummary[userId]
            ? { totalDamage: damageSummary[userId].totalDamage, actionCount: damageSummary[userId].actionCount }
            : null;

            const allPlayers = Object.entries(damageSummary)
            .map(([uid, s]: [string, any]) => ({
                roleName: s.roleName,
                factionId: s.factionId,
                totalDamage: s.totalDamage,
            }))
            .sort((a, b) => b.totalDamage - a.totalDamage);

        const topPlayers = [
            ...allPlayers.filter(p => p.factionId === 'yelu').slice(0, 3),
            ...allPlayers.filter(p => p.factionId === 'association').slice(0, 3),
            ...allPlayers.filter(p => p.factionId === 'wanderer').slice(0, 3),
        ];

        return {
            detail: {
                id: doc.id,
                name: data.name || '未命名戰場',
                startTime: data.startTime?.toDate?.().toISOString() || '',
                endTime: data.endTime?.toDate?.().toISOString() || '',
                monsters: [...(data.monsters || []), ...(data.defeatedMonsters || [])].map((m: any) => ({
                    name: m.name,
                    factionId: m.factionId,
                    originalHp: m.originalHp,
                })),
                mySummary,
                topPlayers,
            }
        };
    } catch (error: any) {
        console.error('Failed to get battle detail:', error);
        return { error: error.message || '讀取戰場詳情失敗。' };
    }
}