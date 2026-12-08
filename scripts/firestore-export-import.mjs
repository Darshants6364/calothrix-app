#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

dotenv.config();

const TOP_LEVEL_COLLECTIONS = [
  'admins',
  'users',
  'trainerCodes',
  'trainerLinks',
  'trainerNotes',
  'invitePreviews',
  'mealLogs',
  'savedMeals',
  'waterLogs',
  'foods',
  'exercises',
  'dailyAdherence',
  'notifications',
  'notificationRateLimits',
  'recipes',
  'recipeBookmarks',
  'workoutPlans',
  'dietPlans',
  'planRevisions',
  'workoutSessions',
  'progressLogs',
  'weeklyCheckIns',
  'weeklySummaries',
  'weeklyAdaptationJobs',
  'chatThreads',
  'aiAssistantThreads',
  'pendingInvites',
  'commissionLedger',
  'billingSubscriptions',
  'paymentTransactions',
  'media',
  'ai_scans',
  'appConfig',
];

const SUBCOLLECTIONS = {
  users: ['private'],
  chatThreads: ['messages'],
  aiAssistantThreads: ['messages'],
};

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      args[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      args[token.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      args[token.slice(2)] = 'true';
    }
  }
  return args;
}

function serializeValue(val) {
  if (val === null || val === undefined) return val;
  if (val instanceof Timestamp || (typeof val === 'object' && typeof val.toDate === 'function' && '_seconds' in val)) {
    return {
      __type__: 'timestamp',
      seconds: val.seconds ?? val._seconds,
      nanoseconds: val.nanoseconds ?? val._nanoseconds ?? 0,
    };
  }
  if (val instanceof Date) {
    return { __type__: 'timestamp', iso: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function deserializeValue(val) {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) {
    return val.map(deserializeValue);
  }
  if (typeof val === 'object') {
    if (val.__type__ === 'timestamp') {
      if (typeof val.seconds === 'number') {
        return new Timestamp(val.seconds, val.nanoseconds || 0);
      }
      if (val.iso) {
        return Timestamp.fromDate(new Date(val.iso));
      }
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = deserializeValue(v);
    }
    return out;
  }
  return val;
}

function createDb(projectId, databaseId) {
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId });
  return databaseId && databaseId !== '(default)'
    ? getFirestore(app, databaseId)
    : getFirestore(app);
}

async function exportFirestore(db, outPath, projectId, databaseId) {
  const dump = {
    exportedAt: new Date().toISOString(),
    projectId,
    databaseId,
    collections: {},
    subcollections: {},
  };

  let totalDocs = 0;

  for (const colName of TOP_LEVEL_COLLECTIONS) {
    const snap = await db.collection(colName).get();
    const docs = {};
    for (const docSnap of snap.docs) {
      docs[docSnap.id] = serializeValue(docSnap.data());
      totalDocs += 1;

      const nestedNames = SUBCOLLECTIONS[colName] || [];
      for (const subName of nestedNames) {
        const subSnap = await docSnap.ref.collection(subName).get();
        if (!subSnap.empty) {
          const subKey = `${colName}/${docSnap.id}/${subName}`;
          dump.subcollections[subKey] = {};
          for (const subDoc of subSnap.docs) {
            dump.subcollections[subKey][subDoc.id] = serializeValue(subDoc.data());
            totalDocs += 1;
          }
        }
      }
    }
    dump.collections[colName] = docs;
  }

  const resolved = path.resolve(outPath);
  fs.writeFileSync(resolved, JSON.stringify(dump, null, 2), 'utf8');
  console.log(`Exported ${totalDocs} documents across ${TOP_LEVEL_COLLECTIONS.length} collections to ${resolved}`);
}

async function importFirestore(db, inPath) {
  const resolved = path.resolve(inPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Input file not found: ${resolved}`);
  }
  const dump = JSON.parse(fs.readFileSync(resolved, 'utf8'));

  const writes = [];
  for (const [colName, docs] of Object.entries(dump.collections || {})) {
    for (const [docId, data] of Object.entries(docs || {})) {
      writes.push({
        ref: db.collection(colName).doc(docId),
        data: deserializeValue(data),
      });
    }
  }

  for (const [subPath, docs] of Object.entries(dump.subcollections || {})) {
    const [parentCol, parentId, subCol] = subPath.split('/');
    if (!parentCol || !parentId || !subCol) continue;
    for (const [docId, data] of Object.entries(docs || {})) {
      writes.push({
        ref: db.collection(parentCol).doc(parentId).collection(subCol).doc(docId),
        data: deserializeValue(data),
      });
    }
  }

  const BATCH_SIZE = 400;
  for (let i = 0; i < writes.length; i += BATCH_SIZE) {
    const batch = db.batch();
    const slice = writes.slice(i, i + BATCH_SIZE);
    for (const item of slice) {
      batch.set(item.ref, item.data, { merge: true });
    }
    await batch.commit();
  }

  console.log(`Imported ${writes.length} documents from ${resolved}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.mode || 'export';
  const projectId = args.project || process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID;
  const databaseId =
    args.database ||
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    '(default)';

  if (!projectId) {
    console.error('Error: Set FIREBASE_PROJECT_ID in environment or pass --project=<id>.');
    process.exit(1);
  }

  const db = createDb(projectId, databaseId);

  if (mode === 'export') {
    const outFile = args.out || `firestore-export-${Date.now()}.json`;
    await exportFirestore(db, outFile, projectId, databaseId);
  } else if (mode === 'import') {
    const inFile = args.in;
    if (!inFile) {
      console.error('Error: --in=<path-to-export.json> is required for import mode.');
      process.exit(1);
    }
    await importFirestore(db, inFile);
  } else {
    console.error(`Unknown --mode=${mode}. Use --mode=export or --mode=import.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
