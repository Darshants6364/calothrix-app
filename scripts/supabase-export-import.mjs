#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config();

const TABLES = [
  'admins',
  'users',
  'user_private_info',
  'app_config',
  'trainer_codes',
  'invite_previews',
  'trainer_links',
  'trainer_notes',
  'pending_invites',
  'foods',
  'exercises',
  'meal_logs',
  'saved_meals',
  'water_logs',
  'recipes',
  'recipe_bookmarks',
  'workout_plans',
  'diet_plans',
  'workout_sessions',
  'progress_logs',
  'weekly_check_ins',
  'daily_adherence',
  'media',
  'chat_threads',
  'chat_messages',
  'notifications',
  'notification_rate_limits',
  'commission_ledger',
  'ai_scans',
  'ai_assistant_threads',
  'ai_assistant_messages',
  'weekly_summaries',
  'plan_revisions',
  'weekly_adaptation_jobs',
];

const TABLE_PK = {
  admins: 'uid',
  users: 'uid',
  user_private_info: 'uid',
  app_config: 'id',
  trainer_codes: 'code',
  invite_previews: 'preview_id',
  notification_rate_limits: 'sender_id',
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

function getSupabaseClient(args) {
  const url = (args.url || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (args.key || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) {
    console.error('Error: Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment (or pass --url and --key).');
    process.exit(1);
  }
  return {
    url,
    supabase: createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  };
}

async function fetchAllRows(supabase, table) {
  const PAGE_SIZE = 1000;
  const rows = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`Failed to read table ${table}: ${error.message}`);
    }
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

async function exportSupabase(supabase, outPath, url) {
  const dump = {
    exportedAt: new Date().toISOString(),
    provider: 'supabase',
    supabaseUrl: url,
    tables: {},
  };

  let totalRows = 0;
  for (const table of TABLES) {
    const rows = await fetchAllRows(supabase, table);
    dump.tables[table] = rows;
    totalRows += rows.length;
  }

  const resolved = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, JSON.stringify(dump, null, 2), 'utf8');
  console.log(`Exported ${totalRows} rows across ${TABLES.length} Supabase tables to ${resolved}`);
}

async function importSupabase(supabase, inPath) {
  const resolved = path.resolve(inPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Input file not found: ${resolved}`);
  }
  const dump = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const tableMap = dump.tables || {};

  let totalImported = 0;
  const BATCH_SIZE = 300;

  for (const table of TABLES) {
    const rows = tableMap[table];
    if (!Array.isArray(rows) || rows.length === 0) continue;
    const pkCol = TABLE_PK[table] || 'id';
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const slice = rows.slice(i, i + BATCH_SIZE);
      const { error } = await supabase
        .from(table)
        .upsert(slice, { onConflict: pkCol });
      if (error) {
        throw new Error(`Failed importing batch into ${table}: ${error.message}`);
      }
      totalImported += slice.length;
    }
  }

  console.log(`Imported ${totalImported} rows from ${resolved}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const mode = args.mode || 'export';
  const { url, supabase } = getSupabaseClient(args);

  if (mode === 'export') {
    const outFile = args.out || `exports/supabase-export-${Date.now()}.json`;
    await exportSupabase(supabase, outFile, url);
  } else if (mode === 'import') {
    const inFile = args.in;
    if (!inFile) {
      console.error('Error: --in=<path-to-export.json> is required for import mode.');
      process.exit(1);
    }
    await importSupabase(supabase, inFile);
  } else {
    console.error(`Unknown --mode=${mode}. Use --mode=export or --mode=import.`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
