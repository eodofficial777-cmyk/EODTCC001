'use server';

import { getAuth } from 'firebase-admin/auth';
import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';
import { RACES } from '@/lib/game-data';
import imageCompression from 'browser-image-compression';
import { ref, uploadBytes, getDownloadURL, getStorage as getAdminStorage } from 'firebase-admin/storage';
import { getApps, initializeApp, cert } from 'firebase-admin/app';

// This is a simplified version of your schema for the server action
interface RegisterPayload {
    account: string;
    characterName: string;
    password: string;
    faction: string;
    race: string;
    plurkAccount: string;
    avatarType: 'url' | 'upload';
    avatarUrl?: string;
    avatarFile?: File; // This will be handled differently on server
    characterSheetType: 'url' | 'upload';
    characterSheetUrl?: string;
    characterSheetFile?: File; // This will be handled differently on server
    [key: string]: any; // To allow for formData access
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
        const userRef = db.collection('users').doc(); // We will get the UID later
        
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

        // The userRef should be for the newly created user UID
        const finalUserRef = db.collection('users').doc(userRecord.uid);
        
        // Note: File upload needs to be handled differently.
        // The file object from the client cannot be directly used in a server action.
        // A common pattern is to upload from the client to get a URL, then send the URL here.
        // For this refactor, we will assume URLs are provided or client uploads first.
        // We will just use the URLs from payload as is, assuming client handled uploads.
        const avatarUrl = payload.avatarUrl || '';
        const characterSheetUrl = payload.characterSheetUrl || '';

        await finalUserRef.set({
            id: userRecord.uid,
            characterId: characterId, // The new sequential character ID
            roleName: payload.characterName,
            plurkInfo: payload.plurkAccount,
            characterSheetUrl: characterSheetUrl,
            avatarUrl: avatarUrl,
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
