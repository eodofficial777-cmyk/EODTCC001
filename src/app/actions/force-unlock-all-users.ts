'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { FieldValue } from 'firebase-admin/firestore';

export async function forceUnlockAllUsers(): Promise<{ success: boolean; message: string; }> {
    const db = getAdminDb();
    
    // Firestore does not support a direct "is not null" query.
    // A common workaround is to query for a range of possible string values if IDs are known to be non-empty.
    const usersSnap = await db.collection('users').where('battleLock', '>', '').get();
    
    if (usersSnap.empty) {
        return { success: true, message: "沒有發現被鎖定的玩家。" };
    }

    const batch = db.batch();
    usersSnap.docs.forEach(doc => {
        batch.update(doc.ref, { battleLock: FieldValue.delete() });
    });

    try {
        await batch.commit();
        return { success: true, message: `已成功強制解鎖 ${usersSnap.size} 名玩家。` };
    } catch (error: any) {
        console.error("Failed to force unlock users:", error);
        return { success: false, message: `解鎖失敗: ${error.message}` };
    }
}
