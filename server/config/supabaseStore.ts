import { supabaseAdmin } from '../../src/lib/supabaseAdmin.ts';
import {
  domainKeyToDb,
  domainToRow,
  rowToDomain,
} from '../../src/shared/supabaseMappers.ts';

export function isSafeDocId(val: string): boolean {
  return /^[a-zA-Z0-9_\-]{3,128}$/.test(val);
}

const COLLECTION_TO_TABLE: Record<string, string> = {
  admins: 'admins',
  users: 'users',
  userPrivateInfo: 'user_private_info',
  appConfig: 'app_config',
  trainerCodes: 'trainer_codes',
  invitePreviews: 'invite_previews',
  trainerLinks: 'trainer_links',
  trainerNotes: 'trainer_notes',
  pendingInvites: 'pending_invites',
  foods: 'foods',
  foodSources: 'food_sources',
  foodNutrients: 'food_nutrients',
  foodAliases: 'food_aliases',
  foodPortions: 'food_portions',
  foodVersions: 'food_versions',
  barcodeProducts: 'barcode_products',
  foodFavorites: 'food_favorites',
  foodRecents: 'food_recents',
  foodSearchAnalytics: 'food_search_analytics',
  exercises: 'exercises',
  mealLogs: 'meal_logs',
  savedMeals: 'saved_meals',
  waterLogs: 'water_logs',
  recipes: 'recipes',
  recipeBookmarks: 'recipe_bookmarks',
  workoutPlans: 'workout_plans',
  dietPlans: 'diet_plans',
  workoutSessions: 'workout_sessions',
  progressLogs: 'progress_logs',
  weeklyCheckIns: 'weekly_check_ins',
  dailyAdherence: 'daily_adherence',
  media: 'media',
  chatThreads: 'chat_threads',
  chatMessages: 'chat_messages',
  notifications: 'notifications',
  notificationRateLimits: 'notification_rate_limits',
  commissionLedger: 'commission_ledger',
  ai_scans: 'ai_scans',
  aiScans: 'ai_scans',
  aiAssistantThreads: 'ai_assistant_threads',
  aiAssistantMessages: 'ai_assistant_messages',
  weeklySummaries: 'weekly_summaries',
  planRevisions: 'plan_revisions',
  weeklyAdaptationJobs: 'weekly_adaptation_jobs',
};

const TABLE_PK_COLUMN: Record<string, string> = {
  admins: 'uid',
  users: 'uid',
  user_private_info: 'uid',
  app_config: 'id',
  trainer_codes: 'code',
  invite_previews: 'preview_id',
  notification_rate_limits: 'sender_id',
  food_sources: 'code',
  food_nutrients: 'food_id',
  barcode_products: 'barcode',
};

export function resolveTableName(collectionOrTable: string): string {
  return COLLECTION_TO_TABLE[collectionOrTable] || collectionOrTable;
}

export function resolvePkColumn(tableName: string): string {
  return TABLE_PK_COLUMN[tableName] || 'id';
}

export interface TableQueryFilter {
  col: string;
  op?: 'eq' | 'gte' | 'lte';
  val: string | number | boolean;
}

export async function getTableRowByKey<T = Record<string, unknown>>(
  tableOrCollection: string,
  keyVal: string,
  keyColOverride?: string
): Promise<T | null> {
  const table = resolveTableName(tableOrCollection);
  const pkCol = keyColOverride || resolvePkColumn(table);
  const { data, error } = await supabaseAdmin
    .from(table)
    .select('*')
    .eq(pkCol, keyVal)
    .maybeSingle();

  if (error) {
    throw new Error(`Supabase GET ${table}/${keyVal} failed: ${error.message}`);
  }
  if (!data) return null;
  return rowToDomain<T>(table, data as Record<string, unknown>, { timestampStyle: 'iso' });
}

export async function queryTableRows<T = Record<string, unknown>>(
  tableOrCollection: string,
  filters: TableQueryFilter[] = [],
  limitCount = 150
): Promise<T[]> {
  const table = resolveTableName(tableOrCollection);
  let q = supabaseAdmin.from(table).select('*');
  for (const f of filters) {
    const dbCol = domainKeyToDb(f.col);
    if (f.op === 'gte') q = q.gte(dbCol, f.val);
    else if (f.op === 'lte') q = q.lte(dbCol, f.val);
    else q = q.eq(dbCol, f.val);
  }
  if (limitCount > 0) {
    q = q.limit(limitCount);
  }
  const { data, error } = await q;
  if (error) {
    throw new Error(`Supabase query ${table} failed: ${error.message}`);
  }
  if (!Array.isArray(data)) return [];
  return data.map((row) =>
    rowToDomain<T>(table, row as Record<string, unknown>, { timestampStyle: 'iso' })
  );
}

export async function countTableRows(
  tableOrCollection: string,
  filters: TableQueryFilter[] = []
): Promise<number> {
  const table = resolveTableName(tableOrCollection);
  let q = supabaseAdmin.from(table).select('*', { count: 'exact', head: true });
  for (const f of filters) {
    const dbCol = domainKeyToDb(f.col);
    if (f.op === 'gte') q = q.gte(dbCol, f.val);
    else if (f.op === 'lte') q = q.lte(dbCol, f.val);
    else q = q.eq(dbCol, f.val);
  }
  const { count, data, error } = await q;
  if (error) {
    throw new Error(`Supabase count ${table} failed: ${error.message}`);
  }
  if (typeof count === 'number') return count;
  return Array.isArray(data) ? data.length : 0;
}

export async function upsertTableRow(
  tableOrCollection: string,
  obj: Record<string, unknown>,
  idVal?: string,
  keyColOverride?: string
): Promise<void> {
  const table = resolveTableName(tableOrCollection);
  const pkCol = keyColOverride || resolvePkColumn(table);
  const row = domainToRow(
    table,
    obj,
    idVal !== undefined ? { idField: pkCol, idValue: idVal } : undefined
  );
  const { error } = await supabaseAdmin.from(table).upsert(row, { onConflict: pkCol });
  if (error) {
    throw new Error(`Supabase upsert ${table} failed: ${error.message}`);
  }
}

export async function insertTableRow(
  tableOrCollection: string,
  obj: Record<string, unknown>,
  idVal?: string,
  keyColOverride?: string
): Promise<void> {
  const table = resolveTableName(tableOrCollection);
  const pkCol = keyColOverride || resolvePkColumn(table);
  const row = domainToRow(
    table,
    obj,
    idVal !== undefined ? { idField: pkCol, idValue: idVal } : undefined
  );
  const { error } = await supabaseAdmin.from(table).insert(row);
  if (error) {
    throw new Error(`Supabase insert ${table} failed: ${error.message}`);
  }
}

export async function updateTableRow(
  tableOrCollection: string,
  idVal: string,
  patch: Record<string, unknown>,
  keyColOverride?: string
): Promise<void> {
  const table = resolveTableName(tableOrCollection);
  const pkCol = keyColOverride || resolvePkColumn(table);
  const row = domainToRow(table, patch);
  delete row[pkCol];
  const { error } = await supabaseAdmin.from(table).update(row).eq(pkCol, idVal);
  if (error) {
    throw new Error(`Supabase update ${table}/${idVal} failed: ${error.message}`);
  }
}

export async function deleteTableRowsWhere(
  tableOrCollection: string,
  filters: Array<{ col: string; val: string }>
): Promise<void> {
  const table = resolveTableName(tableOrCollection);
  let q = supabaseAdmin.from(table).delete();
  for (const f of filters) {
    q = q.eq(domainKeyToDb(f.col), f.val);
  }
  const { error } = await q;
  if (error) {
    throw new Error(`Supabase delete ${table} failed: ${error.message}`);
  }
}
