'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import { RACES } from '@/lib/game-data';

// Payload only contains serializable data
interface RegisterPayload {
    userId: string;
    account: string;
    characterName: string;
    faction: string;
    race: string;
    plurkAccount: string;
    avatarUrl?: string;
    characterSheetUrl?: string;
}

export async function registerCharacter(payload: RegisterPayload): Promise<{ success: boolean; error?: string }> {
    const db = getAdminDb();
    // const auth = getAdminAuth(); // No longer needed for creating user

    try {
        const selectedRace = RACES[payload.race as keyof typeof RACES];

        if (!selectedRace) {
            throw new Error('選擇的種族無效。');
        }
        
        let characterId = 0;
        
        await db.runTransaction(async (transaction) => {
            const counterRef = db.collection('globals').doc('counters');
            const counterSnap = await transaction.get(counterRef);

            if (!counterSnap.exists) {
                characterId = 1;
                transaction.set(counterRef, { userCount: 1 });
            } else {
                characterId = (counterSnap.data()?.userCount || 0) + 1;
                transaction.update(counterRef, { userCount: FieldValue.increment(1) });
            }
        });
        
        // Remove adminAuth.createUser(...) as user is created on client side
        /*
        const userRecord = await auth.createUser({
            email,
            password: payload.password,
            displayName: payload.characterName,
            disabled: false,
        });
        */

        const finalUserRef = db.collection('users').doc(payload.userId);
        
        await finalUserRef.set({
            id: payload.userId,
            characterId: characterId,
            roleName: payload.characterName,
            plurkInfo: payload.plurkAccount,
            characterSheetUrl: payload.characterSheetUrl || '',
            avatarUrl: payload.avatarUrl || '',
            factionId: payload.faction,
            raceId: payload.race,
            registrationDate: FieldValue.serverTimestamp(),
            approved: false,
            honorPoints: 0,
            currency: 50,
            totalCurrencyEarned: 50,
            titles: [],
            equipment: [],
            items: [],
            tasks: [],
            submittedMainQuest: false,
            attributes: {
                hp: selectedRace.hp,
                atk: selectedRace.atk,
                def: selectedRace.def,
            },
        });

        return { success: true };

    } catch (error: any) {
        let message = '發生未知錯誤，請稍後再試。';
        // Handle client-side auth errors if passed, but mostly just DB errors now
        console.error('Registration server action failed:', error);
        return { success: false, error: message };
    }
}
