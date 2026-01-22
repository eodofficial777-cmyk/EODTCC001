'use server';

import { getAuth } from 'firebase-admin/auth';
import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import { RACES } from '@/lib/game-data';

// Payload only contains serializable data
interface RegisterPayload {
    account: string;
    characterName: string;
    password: string;
    faction: string;
    race: string;
    plurkAccount: string;
    avatarUrl?: string;
    characterSheetUrl?: string;
}

export async function registerCharacter(payload: RegisterPayload): Promise<{ success: boolean; error?: string }> {
    const db = getAdminDb(); // Ensures Admin SDK is initialized

    try {
        const email = `${payload.account}@eodtcc.com`;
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
        
        const userRecord = await getAuth().createUser({
            email,
            password: payload.password,
            displayName: payload.characterName,
            disabled: false,
        });

        const finalUserRef = db.collection('users').doc(userRecord.uid);
        
        await finalUserRef.set({
            id: userRecord.uid,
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
            titles: ['title005'],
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
        if (error.code === 'auth/email-already-exists') {
            message = '此登入帳號已被使用，請更換一個新的帳號。';
        } else if (error.code === 'auth/weak-password') {
            message = '密碼強度不足，請設定更長的密碼。';
        }
        console.error('Registration server action failed:', error);
        return { success: false, error: message };
    }
}
