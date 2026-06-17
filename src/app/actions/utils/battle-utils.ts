
'use server';
import { getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, RtdbParticipant, Item, AttributeEffect, CombatEncounter, Skill } from '@/lib/types';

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
    let atkMultiplier = 1.0, defMultiplier = 1.0, hpMultiplier = 1.0;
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
                            const diceStr = isNaN(Number(attrEffect.value)) ? String(attrEffect.value) : `1D${attrEffect.value}`;
                            if (attrEffect.attribute === 'atk') diceAtk.push(diceStr);
                            if (attrEffect.attribute === 'def') diceDef.push(diceStr);
                        }
                        if (attrEffect.operator === '+') {
                            const val = Number(attrEffect.value);
                            if (attrEffect.attribute === 'atk') equipAtk += val;
                            if (attrEffect.attribute === 'def') equipDef += val;
                            if (attrEffect.attribute === 'hp') equipHp += val;
                        }
                        if (attrEffect.operator === '*') {
                            const val = Number(attrEffect.value);
                            if (attrEffect.attribute === 'atk') atkMultiplier += (val - 1);
                            if (attrEffect.attribute === 'def') defMultiplier += (val - 1);
                            if (attrEffect.attribute === 'hp') hpMultiplier += (val - 1);
                        }
                    }
                });
            }
        });
    }

    // 先加固定值，再乘百分比，最後四捨五入
    const finalAtk = Math.round((baseStats.atk + equipAtk) * atkMultiplier);
    const finalDef = Math.round((baseStats.def + equipDef) * defMultiplier);
    const finalMaxHp = Math.round((baseStats.maxHp + equipHp) * hpMultiplier);

    return {
        maxHp: finalMaxHp,
        atk: finalAtk,
        def: finalDef,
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
    allItems: Item[],
    playerSkills: Skill[]
): Promise<RtdbParticipant> {
    const rtdb = getAdminRtdb();
    const participantRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    
    // 1. 先檢查是否已存在，已存在就直接回傳，不做任何寫入
    const snapshot = await participantRef.get();
    if (snapshot.exists()) {
        return snapshot.val() as RtdbParticipant;
    }

    // 2. 不存在才初始化
    const supportedFaction = battleData.participants?.[userId]?.supportedFaction;
    const effectiveFaction = supportedFaction || user.factionId || 'wanderer';
    const equippedItemIds = battleData.participants?.[userId]?.equippedItems || user.equipment || [];
    
    const initialStats = await calculateStatsFromEquipment(user, equippedItemIds, allItems);

    const initialCooldowns: Record<string, number> = {};
    playerSkills.forEach(skill => {
        if (skill.cooldown > 0) {
            initialCooldowns[skill.id] = skill.cooldown;
        }
    });

    const initialParticipantState: RtdbParticipant = {
        isLocked: true,
        currentHp: initialStats.maxHp,
        buffs: [],
        cooldowns: initialCooldowns,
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

    // 3. 用 transaction 確保只有第一個寫入成功
    const result = await participantRef.transaction((currentData) => {
        if (currentData === null) return initialParticipantState;
        return undefined; // 已有資料，放棄寫入
    });

    if (result.committed) {
        return initialParticipantState;
    } else {
        // transaction 被放棄表示已有資料，重新讀取並回傳
        const finalSnapshot = await participantRef.get();
        return finalSnapshot.val() as RtdbParticipant;
    }
}
