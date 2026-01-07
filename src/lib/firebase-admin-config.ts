
// src/lib/firebase-admin-config.ts
import { initializeApp, getApps, cert, getApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

// 確保金鑰格式正確 (處理換行符號的坑)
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

export function initAdmin() {
  if (getApps().length === 0) {
    // 如果還沒初始化，就用憑證 (cert) 初始化
    if (privateKey && serviceAccount.clientEmail) {
        try {
            initializeApp({
                credential: cert(serviceAccount),
            });
            console.log("✅ Firebase Admin SDK Initialized Successfully.");
        } catch (e: any) {
            console.error("🔥 Firebase Admin SDK Initialization Error:", e.message);
        }
    }
  } else {
    // 已經初始化過就直接回傳
    return getApp(); 
  }
}

// 匯出 Admin 版的 Firestore 實例
export const adminDb = getFirestore();
