import { initializeApp, getApps, cert, App } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getDatabase } from 'firebase-admin/database';
import { getAuth } from 'firebase-admin/auth';

const ADMIN_APP_NAME = 'firebase-admin-app-eod';

/**
 * Initializes the Firebase Admin app with a unique name, ensuring a single instance.
 * @returns The initialized Firebase Admin App instance.
 */
function initializeAdminApp(): App {
  // Check if the specific admin app is already initialized
  const existingApp = getApps().find(app => app.name === ADMIN_APP_NAME);
  if (existingApp) {
    return existingApp;
  }

  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY
    ? process.env.FIREBASE_ADMIN_PRIVATE_KEY.replace(/\\n/g, '\n')
    : undefined;

  if (!projectId || !clientEmail || !privateKey) {
    console.error("🔥 Firebase Admin Init Failed. Missing Variables:");
    console.error(" - Project ID:", !!projectId);
    console.error(" - Client Email:", !!clientEmail);
    console.error(" - Private Key:", !!privateKey);
    throw new Error("Firebase Admin Credentials Missing in .env.local");
  }

  try {
    const app = initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      databaseURL: 'https://studio-5205305421-26a3a-default-rtdb.asia-southeast1.firebasedatabase.app/',
    }, ADMIN_APP_NAME); // Give the app a unique name
    
    console.log("✅ Firebase Admin Initialized Successfully");
    return app;
    
  } catch (error) {
    console.error("🔥 Firebase Admin Init Error:", error);
    throw error;
  }
}

/**
 * Gets the Firestore instance from the uniquely named Firebase Admin App.
 * @returns The Firestore database instance.
 */
export function getAdminDb() {
  const app = initializeAdminApp();
  return getFirestore(app);
}

/**
 * Gets the Realtime Database instance from the uniquely named Firebase Admin App.
 * @returns The Realtime Database instance.
 */
export function getAdminRtdb() {
  const app = initializeAdminApp();
  return getDatabase(app);
}

/**
 * Gets the Auth instance from the uniquely named Firebase Admin App.
 * @returns The Auth instance.
 */
export function getAdminAuth() {
    const app = initializeAdminApp();
    return getAuth(app);
}
