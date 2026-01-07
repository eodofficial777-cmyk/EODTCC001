// Using require for firebase-admin to avoid Turbopack issues with CJS/ESM modules in Server Actions.
const admin = require('firebase-admin');
import { firebaseConfig } from '@/firebase/config';

// Helper to initialize Firebase Admin SDK
// This should be outside the action function to be initialized only once per server instance.
export function initAdmin() {
    if (!admin.apps.length) {
        // In a real production environment, you would use service account credentials from environment variables.
        // For development or environments where service account files aren't feasible,
        // using the project ID is a common fallback, relying on Application Default Credentials.
        try {
            admin.initializeApp({
                projectId: firebaseConfig.projectId,
                databaseURL: firebaseConfig.databaseURL,
            });
        } catch (error) {
            console.error("Firebase Admin initialization error:", error);
            // This might happen if the environment is not set up correctly.
            // For example, missing GOOGLE_APPLICATION_CREDENTIALS env var.
        }
    }
}
