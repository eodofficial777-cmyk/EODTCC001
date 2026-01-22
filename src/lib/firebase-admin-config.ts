import { initializeApp, getApps, cert, getApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { firebaseConfig } from '@/firebase/config';

export function getAdminDb() {
  // 1. 檢查 App 是否已經初始化
  // 如果已經有 App 了，直接回傳對應的 Firestore，不重新讀取變數
  if (getApps().length > 0) {
    return getFirestore(getApp());
  }

  // 2. 如果沒有 App，才開始讀取環境變數 (確保是在執行階段讀取)
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  // 處理換行符號
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY
    ? process.env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, '\n')
    : undefined;

  // 3. 防呆檢查：印出是缺了哪一個 (不會洩漏 Key，只顯示有無)
  if (!projectId || !clientEmail || !privateKey) {
    console.error("🔥 Firebase Admin Init Failed. Missing Variables:");
    console.error(" - Project ID:", !!projectId);
    console.error(" - Client Email:", !!clientEmail);
    console.error(" - Private Key:", !!privateKey);
    throw new Error("Firebase Admin Credentials Missing in .env.local");
  }

  // 4. 初始化 App
  try {
    const app = initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      databaseURL: firebaseConfig.databaseURL,
    });
    console.log("✅ Firebase Admin Initialized Successfully");
    return getFirestore(app);
    
  } catch (error) {
    console.error("🔥 Firebase Admin Init Error:", error);
    throw error;
  }
}
