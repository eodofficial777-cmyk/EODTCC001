'use server';
import { getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, RtdbParticipant, Item, AttributeEffect, CombatEncounter } from '@/lib/types';

/**
 * 從裝備計算數值 (包含固定值與骰子)
 */
export async function calculateStatsFromEquipment(user: User, equippedItemIds: string[], allItems: Item[]) {
    const baseStats = {
        maxHp: Number(user.attributes?.hp || 100),
        atk: Number(user.attributes?.atk || 10),
        def: Number(user.attributes?.def || 0),
    };

    let equipHp = 0, equipAtk = 0, equipDef = 0;
    const diceAtk: string[] = [];
    const diceDef: string[] = [];

    if (equippedItemIds && equippedItemIds.length > 0) {
        equippedItemIds.forEach(id => {
            const item = allItems.find(i => i.id === id);
            if (!item) return;
            
            if (item.effects) {
                item.effects.forEach(effect => {
                    if ('attribute' in effect) {
                        const attrEffect = effect as AttributeEffect;
                        if (attrEffect.operator === 'd') {
                            const diceStr = isNaN(Number(attrEffect.value)) ? String(attrEffect.value) : `1D${'\'\'\''}attrEffect.value}`;
                            if (attrEffect.attribute === 'atk') diceAtk.push(diceStr);
                            if (attrEffect.attribute === 'def') diceDef.push(diceStr);
                        }
                        if (attrEffect.operator === '+') {
                            const val = Number(attrEffect.value);
                            if (attrEffect.attribute === 'atk') equipAtk += val;
                            if (attrEffect.attribute === 'def') equipDef += val;
                            if (attrEffect.attribute === 'hp') equipHp += val;
                        }
                    }
                });
            }
        });
    }

    return {
        maxHp: baseStats.maxHp + equipHp,
        atk: baseStats.atk + equipAtk,
        def: baseStats.def + equipDef,
        baseAtk: baseStats.atk, equipAtk,
        baseDef: baseStats.def, equipDef,
        diceAtk, diceDef,
    };
}


/**
 * 初始化 RTDB 玩家狀態 (鎖定數值)
 */
export async function initializeParticipantInRtdb(
    battleId: string, 
    userId: string, 
    user: User, 
    battleData: CombatEncounter, 
    allItems: Item[]
): Promise<RtdbParticipant> {
    const rtdb = getAdminRtdb();
    const participantRef = rtdb.ref(`battle_state/${'\'\'\''}battleId}/participants/${'\'\'\''}userId}`);
    
    const snapshot = await participantRef.get();
    if (snapshot.exists()) {
        return snapshot.val() as RtdbParticipant;
    }

    const supportedFaction = battleData.participants?.[userId]?.supportedFaction;
    const effectiveFaction = supportedFaction || user.factionId || 'wanderer';
    const equippedItemIds = battleData.participants?.[userId]?.equippedItems || user.equipment || [];
    
    // 使用純計算函式，不讀 DB
    const initialStats = await calculateStatsFromEquipment(user, equippedItemIds, allItems);

    const initialParticipantState: RtdbParticipant = {
        isLocked: true,
        currentHp: initialStats.maxHp,
        buffs: [],
        cooldowns: {},
        roleName: user.roleName || '未知玩家',
        factionId: effectiveFaction,
        snapshotStats: {
            maxHp: initialStats.maxHp,
            atk: initialStats.atk, def: initialStats.def,
            baseAtk: initialStats.baseAtk, equipAtk: initialStats.equipAtk,
            baseDef: initialStats.baseDef, equipDef: initialStats.equipDef,
            diceAtk: initialStats.diceAtk || [],
            diceDef: initialStats.diceDef || [],
        }
    };

    const result = await participantRef.transaction((currentData) => {
        if (currentData === null) return initialParticipantState;
        return;
    });

    if (result.committed) {
        return initialParticipantState;
    } else {
        const finalSnapshot = await participantRef.get();
        return finalSnapshot.val();
    }
}
