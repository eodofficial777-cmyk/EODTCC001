'use server';
import { getAdminDb, getAdminRtdb } from '@/lib/firebase-admin-config';
import type { User, Item, AttributeEffect, RtdbParticipant, CombatEncounter } from '@/lib/types';

/**
 * Calculates a user's final stats based on their base attributes and equipped items.
 * This is used to create the "stat snapshot" when a player first acts in battle.
 */
export async function calculateStatsFromEquipment(db: FirebaseFirestore.Firestore, user: User, equippedItemIds: string[]) {
    const baseStats = {
        maxHp: user.attributes.hp,
        atk: user.attributes.atk,
        def: user.attributes.def,
    };
    
    let equipHp = 0;
    let equipAtk = 0;
    let equipDef = 0;
    const diceAtk: string[] = [];
    const diceDef: string[] = [];

    if (equippedItemIds.length > 0) {
        const itemDocs = await Promise.all(equippedItemIds.map(id => db.collection('items').doc(id).get()));
        itemDocs.forEach(doc => {
            if (!doc.exists) return;
            const item = doc.data() as Item;
            item.effects?.forEach(effect => {
                if ('attribute' in effect) {
                    const attrEffect = effect as AttributeEffect;
                    if (attrEffect.attribute === 'hp' && attrEffect.operator === '+') equipHp += Number(attrEffect.value);
                    if (attrEffect.attribute === 'atk' && attrEffect.operator === '+') equipAtk += Number(attrEffect.value);
                    if (attrEffect.attribute === 'def' && attrEffect.operator === '+') equipDef += Number(attrEffect.value);
                    if (attrEffect.attribute === 'atk' && attrEffect.operator === 'd') diceAtk.push(String(attrEffect.value));
                    if (attrEffect.attribute === 'def' && attrEffect.operator === 'd') diceDef.push(String(attrEffect.value));
                }
            });
        });
    }

    return {
        maxHp: baseStats.maxHp + equipHp,
        atk: baseStats.atk + equipAtk,
        def: baseStats.def + equipDef,
        diceAtk,
        diceDef,
        baseAtk: baseStats.atk,
        equipAtk,
        baseDef: baseStats.def,
        equipDef,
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
