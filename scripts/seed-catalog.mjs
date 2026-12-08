#!/usr/bin/env node
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { build } from 'esbuild';
import { createClient } from '@supabase/supabase-js';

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

async function loadCatalogAndMappers() {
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
  const mappersRes = await build({
    entryPoints: [path.join(ROOT_DIR, 'src/shared/supabaseMappers.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
  });

  const foodsMod = await import(
    `data:text/javascript;base64,${Buffer.from(foodsRes.outputFiles[0].text, 'utf8').toString('base64')}`
  );
  const exMod = await import(
    `data:text/javascript;base64,${Buffer.from(exRes.outputFiles[0].text, 'utf8').toString('base64')}`
  );
  const mappersMod = await import(
    `data:text/javascript;base64,${Buffer.from(mappersRes.outputFiles[0].text, 'utf8').toString('base64')}`
  );

  return {
    foods: foodsMod.VERIFIED_INDIAN_FOODS_DATA || [],
    exercises: exMod.EXERCISE_LIBRARY_DATA || [],
    domainToRow: mappersMod.domainToRow,
  };
}

async function upsertInBatches(supabase, table, items, domainToRow, dryRun) {
  const BATCH_SIZE = 300;
  let written = 0;

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const slice = items.slice(i, i + BATCH_SIZE);
    if (dryRun) {
      written += slice.length;
      continue;
    }
    const rows = slice.map((item) => {
      const { id, ...rest } = item;
      return domainToRow(
        table,
        {
          ...rest,
          ownerId: 'system',
        },
        { idField: 'id', idValue: id }
      );
    });
    const { error } = await supabase.from(table).upsert(rows, { onConflict: 'id' });
    if (error) {
      throw new Error(`Upsert ${table} failed: ${error.message}`);
    }
    written += slice.length;
  }
  return written;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dryRun = args['dry-run'] === 'true' || args.dryRun === 'true';
  const { foods, exercises, domainToRow } = await loadCatalogAndMappers();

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

  const supabaseUrl = (args.url || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (args.key || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) {
    console.error('Error: Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const foodsCount = await upsertInBatches(supabase, 'foods', foods, domainToRow, false);
  const exercisesCount = await upsertInBatches(supabase, 'exercises', exercises, domainToRow, false);

  console.log(
    `Seeded ${foodsCount} system foods (${verifiedCount} verified, ${estimateCount} estimate-quality) and ${exercisesCount} system exercises into Supabase (${supabaseUrl}).`
  );
}

main().catch((err) => {
  console.error('Catalog seed failed:', err);
  process.exit(1);
});
