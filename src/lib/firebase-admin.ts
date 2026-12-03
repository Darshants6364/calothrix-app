import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import appletConfig from '../../firebase-applet-config.json' with { type: 'json' };

const projectId = process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId;
const storageBucket =
  process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId,
      ...(storageBucket ? { storageBucket } : {}),
    });

export const adminAuth = getAuth(adminApp);

