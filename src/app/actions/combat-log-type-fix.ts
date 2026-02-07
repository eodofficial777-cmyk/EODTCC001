
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';

export async function fixCombatLogType() {
  const db = getAdminDb();
  
  try {
    const encountersSnapshot = await db.collection('combatEncounters').get();
    
    for (const encounterDoc of encountersSnapshot.docs) {
      const logsRef = encounterDoc.ref.collection('combatLogs');
      const logsSnapshot = await logsRef.get();
      
      if (logsSnapshot.empty) continue;

      const batch = db.batch();
      let updatedCount = 0;

      logsSnapshot.forEach(logDoc => {
        const logData = logDoc.data();
        // Check if the 'damage' field exists and is a string
        if (logData.damage && typeof logData.damage === 'string') {
          const newDamage = parseInt(logData.damage, 10);
          if (!isNaN(newDamage)) {
            batch.update(logDoc.ref, { damage: newDamage });
            updatedCount++;
          }
        }
      });
      
      if (updatedCount > 0) {
        await batch.commit();
        console.log(`Fixed ${updatedCount} logs in encounter ${encounterDoc.id}`);
      }
    }
    
    return { success: true, message: "Log fixing process completed." };

  } catch (error: any) {
    console.error("Failed to fix combat logs:", error);
    return { success: false, error: error.message };
  }
}
