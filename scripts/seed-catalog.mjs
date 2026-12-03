#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { build } from 'esbuild';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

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

async function loadCatalogFromSource() {
  const foodsRes = await build({
    entryPoints: [path.join(ROOT_DIR, 'src/data/indianFoods.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });
  const exRes = await build({
    entryPoints: [path.join(ROOT_DIR, 'src/data/exercises.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });

  const foodsCode = foodsRes.outputFiles[0].text;
  const exCode = exRes.outputFiles[0].text;

  const foodsMod = await import(
    `data:text/javascript;base64,${Buffer.from(foodsCode, 'utf8').toString('base64')}`
  );
  const exMod = await import(
    `data:text/javascript;base64,${Buffer.from(exCode, 'utf8').toString('base64')}`
  );

  return {
    foods: foodsMod.VERIFIED_INDIAN_FOODS_DATA || [],
    exercises: exMod.EXERCISE_LIBRARY_DATA || [],
  };
}

function resolveProjectConfig(args) {
  const fallbackPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  let fallback = {};
  if (fs.existsSync(fallbackPath)) {
    fallback = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
  }

  const projectId =
    args.project ||
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    fallback.projectId;
  const databaseId =
    args.database ||
    process.env.FIREBASE_FIRESTORE_DATABASE_ID ||
    process.env.VITE_FIREBASE_FIRESTORE_DATABASE_ID ||
    fallback.firestoreDatabaseId ||
    '(default)';

  return { projectId, databaseId };
}

function stripUndefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

async function commitInBatches(db, collectionName, items, dryRun) {
  const BATCH_SIZE = 400;
  let written = 0;

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const slice = items.slice(i, i + BATCH_SIZE);
    if (dryRun) {
      written += slice.length;
      continue;
    }
    const batch = db.batch();
    for (const item of slice) {
      const ref = db.collection(collectionName).doc(item.id);
      const { id: _ignoreId, ...rest } = item;
      const payload = stripUndefined({
        ...rest,
        ownerId: 'system',
        createdAt: FieldValue.serverTimestamp(),
      });
      batch.set(ref, payload, { merge: true });
    }
    await batch.commit();
    written += slice.length;
  }
  return written;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dryRun = args['dry-run'] === 'true' || args.dryRun === 'true';
  const { foods, exercises } = await loadCatalogFromSource();

  if (!foods.length || !exercises.length) {
    throw new Error(`Catalog load failed (foods=${foods.length}, exercises=${exercises.length}).`);
  }

  const verifiedCount = foods.filter((f) => f.verified === true).length;
  const estimateCount = foods.length - verifiedCount;

  if (dryRun) {
    console.log(
      `[dry-run] Verified catalog load: ${foods.length} foods (${verifiedCount} verified, ${estimateCount} estimate-quality) & ${exercises.length} exercises.`
    );
    return;
  }

  const { projectId, databaseId } = resolveProjectConfig(args);
  if (!projectId) {
    console.error('Error: Set FIREBASE_PROJECT_ID or pass --project=<id>.');
    process.exit(1);
  }

  const app = getApps().length ? getApp() : initializeApp({ projectId });
  const db =
    databaseId && databaseId !== '(default)'
      ? getFirestore(app, databaseId)
      : getFirestore(app);

  const foodsCount = await commitInBatches(db, 'foods', foods, false);
  const exercisesCount = await commitInBatches(db, 'exercises', exercises, false);

  console.log(
    `Seeded ${foodsCount} system foods (${verifiedCount} verified, ${estimateCount} estimate-quality) and ${exercisesCount} system exercises into ${projectId}/${databaseId}.`
  );
}

main().catch((err) => {
  console.error('Catalog seed failed:', err);
  process.exit(1);
});
