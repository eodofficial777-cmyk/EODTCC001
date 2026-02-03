
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import type { CombatEncounter, Item, AttributeEffect, User } from '@/lib/types';

export async function equipItem(userId: string, battleId: string, itemIds: string[]): Promise<{ success: boolean; error?: string }> {
  if (!userId || !battleId) return { success: false, error: 'Invalid parameters' };

  try {
    const db = getAdminDb();
    const battleRef = db.collection('combatEncounters').doc(battleId);
    const userRef = db.collection('users').doc(userId);

    await db.runTransaction(async (transaction) => {
        const battleDoc = await transaction.get(battleRef);
        const userDoc = await transaction.get(userRef);

        if (!battleDoc.exists) throw new Error('Battle not found');
        if (!userDoc.exists) throw new Error('User not found');
        
        const battle = battleDoc.data() as CombatEncounter;
        const user = userDoc.data() as User;
        
        // Allow changes in preparing or active (before lock)
        if (battle.status !== 'active' && battle.status !== 'preparing') throw new Error('Battle is not open for equipment changes');
        
        const participant = battle.participants?.[userId];
        
        // Strict Lock Check (Rule 5)
        if (battle.status === 'active' && participant?.isEquipmentLocked) {
             throw new Error('戰鬥期間已鎖定裝備，無法更換。');
        }

        // Validate Item Count
        if (itemIds.length > 2) throw new Error('最多只能裝備兩件物品。');

        // Calculate New Max HP
        let newMaxHP = user.attributes.hp;
        if (itemIds.length > 0) {
            const itemRefs = itemIds.map(id => db.collection('items').doc(id));
            const itemDocs = await Promise.all(itemRefs.map(ref => transaction.get(ref)));
            itemDocs.forEach(doc => {
                if (doc.exists) {
                    const item = doc.data() as Item;
                    item.effects?.forEach(eff => {
                         const effect = eff as AttributeEffect;
                         if (effect.attribute === 'hp' && effect.operator === '+') {
                             newMaxHP += Number(effect.value);
                         }
                    });
                }
            });
        }

        // Determine new Current HP
        // If participant exists, we respect their current HP (damage taken), but cap it at new MaxHP.
        // We do NOT free heal them (adding maxHP doesn't add currentHP automatically in most systems, or does it?)
        // In this specific game context (based on previous code), it seemed to reset HP.
        // BUT, the user prompt complaint about "using 30HP skill heals to full".
        // This implies we should be careful about "Resetting" HP.
        // If the battle is preparing, full heal is fine.
        // If battle is active, we should probably preserve damage % or absolute value?
        // Let's assume absolute value is preserved, capped at new MaxHP.
        
        let newHP = newMaxHP;
        
        if (battle.status === 'active' && participant) {
             // If already in battle, preserve current HP but cap at new MaxHP
             // This prevents healing by swapping items
             // But if I equip a +HP item, shouldn't my current HP go up?
             // Usually: CurrentHP += (NewMaxHP - OldMaxHP) is "Keep Deficit Constant" or "Keep relative %"?
             // Or "Keep Current Absolute"?
             // If I have 100/100, equip +50. New 100/150? Or 150/150?
             // If I have 10/100, equip +50. New 10/150?
             // A safe approach for "Preparation" phase is Full HP.
             // But if I took damage...
             // Given the prompt "Free Preparation (Rules 1 & 2)", it implies I can change freely.
             // If I haven't locked, I haven't acted. 
             // If I haven't acted, maybe I haven't been hit? 
             // (Monsters attack players who acted? Or random?)
             // If I can be hit before acting, then `participant.hp` < `participant.maxHP`.
             // I will use `Math.min(participant.hp, newMaxHP)` to be safe.
             // Actually, if I equip +HP item, I probably want that HP to be available?
             // But to avoid complexity and exploit, let's just use `Math.min(currentHP, newMaxHP)` if participant exists.
             // If participant doesn't exist, `newHP = newMaxHP`.
             if (participant.hp !== undefined) {
                 newHP = Math.min(participant.hp, newMaxHP);
                 // Edge case: If I equip +HP item, I don't get the extra HP as current HP?
                 // If so, I start with less than full HP?
                 // That seems punishable.
                 // But full heal is exploitable.
                 // Let's stick to: If preparing, Full HP. If Active, Min(Current, Max).
             }
        }
        
        // Override: The previous code ALWAYS reset HP. 
        // If the user hasn't locked, they are effectively "preparing".
        // I'll stick to what the previous code did loosely but safer: 
        // If status is 'preparing', set to newMaxHP.
        // If status is 'active', use Math.min(participant.hp, newMaxHP) (Prevent healing).
        
        if (battle.status === 'preparing') {
            newHP = newMaxHP;
        }

        const updateData: any = {
            [`participants.${userId}.equippedItems`]: itemIds,
            [`participants.${userId}.hp`]: newHP, 
            [`participants.${userId}.roleName`]: user.roleName,
            [`participants.${userId}.factionId`]: user.factionId,
        };

        transaction.update(battleRef, updateData);
    });
    
    return { success: true };
  } catch (error: any) {
    console.error('Equip item failed:', error);
    return { success: false, error: error.message };
  }
}
