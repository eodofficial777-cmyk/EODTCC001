
'use server';
import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, RtdbParticipant, Item, AttributeEffect, CombatEncounter } from '@/lib/types';

/**
 * 從裝備計算數值 (包含固定值與骰子)
 */
export function calculateStatsFromEquipment(user: User, equippedItemIds: string[], allItems: Item[]) {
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
export async function initializeParticipantInRtdb(battleId: string, userId: string, allItems: Item[]): Promise<RtdbParticipant> {
    const db = getAdminDb();
    const rtdb = getAdminRtdb();
    const participantRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    
    // 檢查是否已存在
    const snapshot = await participantRef.get();
    if (snapshot.exists()) {
        return snapshot.val() as RtdbParticipant;
    }

    // --- 初始化邏輯 ---
    const userSnap = await db.collection('users').doc(userId).get();
    if (!userSnap.exists) throw new Error("User not found.");
    const user = userSnap.data() as User;
    
    const battleSnap = await db.collection('combatEncounters').doc(battleId).get();
    const battleData = battleSnap.data() as CombatEncounter | undefined;
    
    // 1. 判斷真實陣營
    const supportedFaction = battleData?.participants?.[userId]?.supportedFaction;
    const effectiveFaction = supportedFaction || user.factionId || 'wanderer';

    // 2. 取得裝備列表 (優先使用戰場紀錄的裝備，若無則用 User 身上的)
    const equippedItemIds = battleData?.participants?.[userId]?.equippedItems || user.equipment || [];
    
    // 3. 計算數值 (包含骰子)
    const initialStats = calculateStatsFromEquipment(user, equippedItemIds, allItems);
    
    // 4. 建構 RTDB 物件
    const initialParticipantState: RtdbParticipant = {
        isLocked: true, // 初始化即鎖定 (視您的規則而定)
        currentHp: initialStats.maxHp, // 滿血進場
        buffs: [],
        cooldowns: {},
        roleName: user.roleName || '未知玩家',
        factionId: effectiveFaction,
        
        // 🔥【關鍵修正】將計算出的骰子資料寫入 snapshotStats
        snapshotStats: {
            maxHp: initialStats.maxHp,
            atk: initialStats.atk,
            def: initialStats.def,
            baseAtk: initialStats.baseAtk,
            equipAtk: initialStats.equipAtk,
            baseDef: initialStats.baseDef,
            equipDef: initialStats.equipDef,
            
            // 👇 這裡就是之前漏掉的！一定要存進去！
            diceAtk: initialStats.diceAtk || [],
            diceDef: initialStats.diceDef || []
        }
    };

    // Transaction 寫入 (避免並發衝突)
    const result = await participantRef.transaction((currentData) => {
        if (currentData === null) return initialParticipantState;
        return; // 如果已經有了就不覆蓋
    });

    if (result.committed) {
        return initialParticipantState;
    } else {
        // If the transaction aborted, the data already exists, so we get it again.
        const finalSnapshot = await participantRef.get();
        return finalSnapshot.val();
    }
}
