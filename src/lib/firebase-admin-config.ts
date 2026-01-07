// src/lib/firebase-admin-config.ts
import { initializeApp, getApps, cert, getApp, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

// 1. 處理私鑰換行問題 (這段保留，寫得很好)
const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY
  ? process.env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, '\n')
  : undefined;

if (!process.env.FIREBASE_ADMIN_CLIENT_EMAIL || !privateKey) {
  // 如果在 Build 階段或沒有金鑰，印出警告 (防止 Vercel Build 失敗)
  console.warn('⚠️ Firebase Admin SDK missing credentials. Check your .env.local file.');
}

const serviceAccount = {
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
  privateKey: privateKey,
};

// 2. 定義全域變數來暫存實體 (Singleton 模式)
let app: App;
let firestore: Firestore;

// 3. 這是唯一的出口函式
export function getAdminDb() {
  // A. 第一步：確保 App 已初始化
  if (getApps().length === 0) {
    if (!privateKey || !serviceAccount.clientEmail) {
      throw new Error("⚠️ Firebase Admin Key is missing! Check .env.local");
    }
    
    try {
      app = initializeApp({
        credential: cert(serviceAccount),
      });
      console.log("✅ Firebase Admin App Initialized");
    } catch (error) {
      console.error("🔥 Admin Init Error:", error);
      throw error;
    }
  } else {
    app = getApp(); // 已經初始化過，直接抓回來
  }

  // B. 第二步：確保 Firestore 實體存在
  // 這時候因為上面已經保證 app 存在且有憑證，所以 getFirestore 一定會成功
  if (!firestore) {
    firestore = getFirestore(app);
  }

  // C. 回傳這個帶著權限的 DB
  return firestore;
}
