
'use server';

import { getAdminDb } from '@/lib/firebase-admin-config';
import { revalidatePath } from 'next/cache';
import type { Task } from '@/lib/types';

export async function resetSeason() {
  try {
    const db = getAdminDb();
    
    // 1. 獲取當前賽季資料 (為了拿到開始時間和目前分數)
    const currentSeasonRef = db.collection('war-seasons').doc('current');
    const currentSeasonSnap = await currentSeasonRef.get();
    
    if (!currentSeasonSnap.exists) {
      return { error: '找不到當前賽季資料' };
    }

    const currentData = currentSeasonSnap.data();
    if (!currentData) return { error: '賽季資料為空' };

    // 2. 關鍵步驟：計算「活躍人數」
    console.log("🔍 開始計算活躍人數...");
    
    let tasksQuery: FirebaseFirestore.Query = db.collection('tasks').where('status', '==', 'approved'); 
    
    // 如果有 startDate，務必加上 .where('submissionDate', '>=', currentData.startDate)
    if (currentData.startDate) {
        tasksQuery = tasksQuery.where('submissionDate', '>=', currentData.startDate);
    }
      
    const tasksSnap = await tasksQuery.get();

    const yeluActiveSet = new Set<string>();
    const assocActiveSet = new Set<string>();
    const wandererContributingToYelu = new Set<string>();
    const wandererContributingToAssoc = new Set<string>();

    tasksSnap.docs.forEach(doc => {
      const task = doc.data() as Task;
      if (task.userFactionId === 'yelu') {
        yeluActiveSet.add(task.userId);
      } else if (task.userFactionId === 'association') {
        assocActiveSet.add(task.userId);
      } else if (task.userFactionId === 'wanderer') {
          if (task.factionContribution === 'yelu') {
              wandererContributingToYelu.add(task.userId);
          } else if (task.factionContribution === 'association') {
              wandererContributingToAssoc.add(task.userId);
          }
      }
    });

    // 取得最終活躍人數
    const yeluCount = yeluActiveSet.size;
    const assocCount = assocActiveSet.size;
    const totalActive = yeluCount + assocCount;

    console.log(`📊 活躍人數統計 - 夜鷺: ${yeluCount}, 協會: ${assocCount}, 總計: ${totalActive}`);

    // 3. 計算權重 (Weight)
    const yeluWeight = yeluCount > 0 ? (totalActive / yeluCount) : 1;
    const assocWeight = assocCount > 0 ? (totalActive / assocCount) : 1;

    // 4. 計算最終加權分數 (Final Score)
    const yeluRawScore = currentData.yelu?.rawScore || 0;
    const assocRawScore = currentData.association?.rawScore || 0;

    const yeluFinalScore = Math.round(yeluRawScore * yeluWeight);
    const assocFinalScore = Math.round(assocRawScore * assocWeight);

    console.log(`🧮 分數結算:`);
    console.log(` - 夜鷺: ${yeluRawScore} * ${yeluWeight.toFixed(2)} = ${yeluFinalScore}`);
    console.log(` - 協會: ${assocRawScore} * ${assocWeight.toFixed(2)} = ${assocFinalScore}`);

    // 5. 準備封存資料 (Archive Data)
    const archiveData = {
      id: `season-${new Date().toISOString().split('T')[0]}`,
      archivedAt: new Date().toISOString(),
      startDate: currentData.startDate?.toDate ? currentData.startDate.toDate().toISOString() : new Date().toISOString(),
      winner: yeluFinalScore > assocFinalScore ? 'yelu' : (assocFinalScore > yeluFinalScore ? 'association' : 'draw'),
      yelu: {
        rawScore: yeluRawScore,
        activeCount: yeluCount,
        weight: Number(yeluWeight.toFixed(2)),
        finalScore: yeluFinalScore,
        activePlayers: Array.from(yeluActiveSet),
        contributingWanderers: Array.from(wandererContributingToYelu),
      },
      association: {
        rawScore: assocRawScore,
        activeCount: assocCount,
        weight: Number(assocWeight.toFixed(2)),
        finalScore: assocFinalScore,
        activePlayers: Array.from(assocActiveSet),
        contributingWanderers: Array.from(wandererContributingToAssoc),
      }
    };

    // 6. 寫入歷史紀錄
    await db.collection('war-seasons-archive').doc(archiveData.id).set(archiveData);

    // 7. 重置當前賽季 (開啟新局)
    await currentSeasonRef.set({
      id: 'current',
      startDate: new Date(),
      yelu: { rawScore: 0, activePlayers: [] },
      association: { rawScore: 0, activePlayers: [] }
    });

    console.log("✅ 賽季重置完成！");
    revalidatePath('/dashboard/conflict');
    revalidatePath('/dashboard/admin/history');

    return { success: true };

  } catch (error: any) {
    console.error("❌ Reset Season Error:", error);
    return { error: error.message };
  }
}
