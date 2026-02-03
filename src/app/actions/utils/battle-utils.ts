
'use server';
import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, AttributeEffect, RtdbParticipant, CombatEncounter } from '@/lib/types';

/**
 * Calculates a user's final stats based on their base attributes and equipped items.
 * This is used to create the "stat snapshot" when a player first acts in battle.
 */
export async function calculateStatsFromEquipment(db: FirebaseFirestore.Firestore, user: User, equippedItemIds: string[]) {
    // 1. 基礎數值 with safety checks
    const baseStats = {
        maxHp: Number(user.attributes?.hp || 100),
        atk: Number(user.attributes?.atk || 10),
        def: Number(user.attributes?.def || 0),
    };
    
    // 2. 準備變數
    let equipHp = 0;
    let equipAtk = 0;
    let equipDef = 0;
    const diceAtk: string[] = [];
    const diceDef: string[] = [];

    // 3. 實際去資料庫讀取裝備資料
    if (equippedItemIds && equippedItemIds.length > 0) {
        try {
            // 使用 Promise.all 平行讀取所有裝備文件
            const itemRefs = equippedItemIds.map(id => db.collection('items').doc(id).get());
            const itemSnaps = await Promise.all(itemRefs);

            itemSnaps.forEach(snap => {
                if (snap.exists) {
                    const item = snap.data() as Item;
                    
                    if (item.effects) {
                        item.effects.forEach(effect => {
                            if ('attribute' in effect) {
                                const attrEffect = effect as AttributeEffect;

                                // 處理 A. 骰子 (d)
                                if (attrEffect.operator === 'd') {
                                    const diceStr = attrEffect.value as string;
                                    if (attrEffect.attribute === 'atk') diceAtk.push(diceStr);
                                    if (attrEffect.attribute === 'def') diceDef.push(diceStr);
                                }

                                // 處理 B. 固定數值 (+)
                                if (attrEffect.operator === '+') {
                                    const val = Number(attrEffect.value);
                                    if (!isNaN(val)) {
                                        if (attrEffect.attribute === 'atk') equipAtk += val;
                                        if (attrEffect.attribute === 'def') equipDef += val;
                                        if (attrEffect.attribute === 'hp') equipHp += val;
                                    }
                                }
                            }
                        });
                    }
                }
            });
        } catch (error) {
            console.error("Error calculating equipment stats:", error);
        }
    }

    // 4. 回傳詳細 breakdown
    return {
        maxHp: baseStats.maxHp + equipHp,
        
        // 總固定值 (Base + Equip Flat)
        atk: baseStats.atk + equipAtk,
        def: baseStats.def + equipDef,
        
        // 拆解值 (顯示用)
        baseAtk: baseStats.atk,
        equipAtk: equipAtk,
        baseDef: baseStats.def,
        equipDef: equipDef,
        
        // 骰子陣列
        diceAtk,
        diceDef,
    };
}


/**
 * Ensures a participant's state exists in the Realtime Database for a given battle.
 * If it doesn't exist, it initializes it based on their Firestore data.
 * This function is critical to prevent frontend crashes from reading null RTDB nodes.
 * @returns The participant's current state from RTDB.
 */
export async function initializeParticipantInRtdb(battleId: string, userId: string): Promise<RtdbParticipant> {
    const db = getAdminDb();
    const rtdb = getAdminRtdb();
    const participantRef = rtdb.ref(`battle_state/${battleId}/participants/${userId}`);
    const snapshot = await participantRef.get();

    if (snapshot.exists()) {
        return snapshot.val() as RtdbParticipant;
    }

    // If node doesn't exist, create it.
    const userSnap = await db.collection('users').doc(userId).get();
    if (!userSnap.exists) throw new Error("User not found during battle initialization.");
    const user = userSnap.data() as User;
    
    const battleSnap = await db.collection('combatEncounters').doc(battleId).get();
    if (!battleSnap.exists) throw new Error("Battle not found during participant initialization.");
    const battleData = battleSnap.data() as CombatEncounter;
    const equippedItemIds = battleData.participants?.[userId]?.equippedItems || [];
    
    const supportedFaction = battleData.participants?.[userId]?.supportedFaction;
    const finalFaction = supportedFaction || user.factionId;

    const initialStats = await calculateStatsFromEquipment(db, user, equippedItemIds);
    
    const initialParticipantState: RtdbParticipant = {
        roleName: user.roleName,
        factionId: finalFaction,
        isLocked: false,
        currentHp: initialStats.maxHp,
        // snapshotStats is intentionally left undefined until the first action.
        buffs: [],
        cooldowns: {},
    };

    await participantRef.set(initialParticipantState);
    return initialParticipantState;
}
