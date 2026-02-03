'use server';

import { getAdminAuth, getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import { RACES } from '@/lib/game-data';

// Payload is updated to receive the UID from the client
interface RegisterPayload {
    uid: string;
    characterName: string;
    faction: string;
    race: string;
    plurkAccount: string;
    avatarUrl?: string;
    characterSheetUrl?: string;
}

export async function registerCharacter(payload: RegisterPayload): Promise<{ success: boolean; error?: string }> {
    const db = getAdminDb();
    const auth = getAdminAuth();

    try {
        const selectedRace = RACES[payload.race as keyof typeof RACES];

        if (!selectedRace) {
            throw new Error('選擇的種族無效。');
        }
        
        let characterId = 0;
        
        // This transactional logic for a unique, sequential ID MUST run on the server.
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

        // The auth user is already created on the client, so we just create the Firestore doc.
        const finalUserRef = db.collection('users').doc(payload.uid);
        
        await finalUserRef.set({
            id: payload.uid,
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
        
        // Set a default custom claim
        await auth.setCustomUserClaims(payload.uid, { isAdmin: false });

        return { success: true };

    } catch (error: any) {
        // This is a critical failure state: Auth user exists, but Firestore doc creation failed.
        // Manual intervention might be needed by an admin.
        console.error('Firestore user document creation failed:', error);
        return { success: false, error: `建立角色資料時發生錯誤: ${error.message}` };
    }
}
