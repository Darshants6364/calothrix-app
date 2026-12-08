#!/usr/bin/env node
import fs from 'fs';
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

function csvCell(value) {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function loadCatalogAndMappers() {
  const foodsRes = await build({
    entryPoints: [path.join(ROOT_DIR, 'src/data/indianFoods.ts')],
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
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(foodsRes.outputFiles[0].text, 'utf8').toString('base64')}`
  );
  const mappersMod = await import(
    `data:text/javascript;base64,${Buffer.from(mappersRes.outputFiles[0].text, 'utf8').toString('base64')}`
  );
  return {
    foods: mod.VERIFIED_INDIAN_FOODS_DATA || [],
    rowToDomain: mappersMod.rowToDomain,
  };
}

async function loadSupabaseFoods(args, rowToDomain) {
  const supabaseUrl = (args.url || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (args.key || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !serviceKey) return [];

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await supabase
    .from('foods')
    .select('*')
    .eq('owner_id', 'system');
  if (error) {
    throw new Error(`Failed reading foods from Supabase: ${error.message}`);
  }
  return (data || []).map((row) => rowToDomain('foods', row, { timestampStyle: 'iso' }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outPath = path.resolve(
    ROOT_DIR,
    args.out || 'exports/unverified-foods.csv'
  );

  const { foods: catalogFoods, rowToDomain } = await loadCatalogAndMappers();
  let sourceFoods = catalogFoods;
  let sourceLabel = 'in-code catalog';

  if (args['from-supabase'] === 'true') {
    const dbFoods = await loadSupabaseFoods(args, rowToDomain);
    if (dbFoods.length > 0) {
      const byId = new Map(catalogFoods.map((f) => [f.id, f]));
      dbFoods.forEach((f) => byId.set(f.id, { ...byId.get(f.id), ...f }));
      sourceFoods = Array.from(byId.values());
      sourceLabel = 'Supabase + catalog merge';
    }
  }

  const verifiedCount = sourceFoods.filter((f) => f.verified === true).length;
  const unverified = sourceFoods.filter((f) => f.verified !== true);

  const headers = [
    'id',
    'name',
    'brand',
    'category',
    'servingLabel',
    'servingGrams',
    'calories_per_serving',
    'protein_g',
    'carbs_g',
    'fat_g',
    'kcal_per_100g',
    'protein_per_100g',
    'carbs_per_100g',
    'fat_per_100g',
    'verified',
    'spot_check_status',
    'reviewer_notes',
  ];

  const rows = [headers.map(csvCell).join(',')];
  for (const f of unverified) {
    const p100 = f.per100g || {};
    rows.push(
      [
        f.id,
        f.name,
        f.brand || '',
        f.category || '',
        f.servingLabel || '',
        f.servingGrams ?? 100,
        f.calories ?? 0,
        f.protein ?? 0,
        f.carbs ?? 0,
        f.fat ?? 0,
        p100.calories ?? '',
        p100.protein ?? '',
        p100.carbs ?? '',
        p100.fat ?? '',
        'false',
        '',
        '',
      ]
        .map(csvCell)
        .join(',')
    );
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${rows.join('\n')}\n`, 'utf8');

  console.log(
    `Exported ${unverified.length} unverified foods (Verified: ${verifiedCount} / Total: ${sourceFoods.length}) from ${sourceLabel} -> ${path.relative(ROOT_DIR, outPath)}`
  );
}

main().catch((err) => {
  console.error('Failed to export unverified foods:', err);
  process.exit(1);
});
