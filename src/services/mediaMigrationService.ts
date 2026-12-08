import { supabase } from '../lib/supabase.ts';
import { type MediaCategory, uploadMediaDataUrlStrictToStorage } from './storageService.ts';

export interface MediaMigrationSummary {
  totalFound: number;
  migratedCount: number;
  updatedRefsCount: number;
  failedCount: number;
}

/**
 * One-time client-authorized migration of legacy `media` base64 rows
 * to private Supabase Storage paths (`storage://users/{uid}/media/...`).
 */
export async function migrateLegacyMediaDocsForUser(uid: string): Promise<MediaMigrationSummary> {
  const { data: mediaRows, error } = await supabase
    .from('media')
    .select('*')
    .eq('owner_id', uid);

  if (error || !mediaRows || mediaRows.length === 0) {
    return { totalFound: 0, migratedCount: 0, updatedRefsCount: 0, failedCount: 0 };
  }

  const migratedMap = new Map<string, string>();
  let failedCount = 0;

  for (const row of mediaRows as Array<{
    id: string;
    owner_id: string;
    shared_with_trainer?: boolean;
    category?: MediaCategory;
    mime_type?: string;
    data_url?: string;
  }>) {
    if (!row.data_url) {
      failedCount += 1;
      continue;
    }
    try {
      const storageUri = await uploadMediaDataUrlStrictToStorage({
        ownerId: uid,
        sharedWithTrainer: Boolean(row.shared_with_trainer),
        category: row.category || 'meal',
        mimeType: row.mime_type || 'image/jpeg',
        dataUrl: row.data_url,
      });
      migratedMap.set(`media://${row.id}`, storageUri);
      migratedMap.set(row.id, storageUri);
    } catch {
      failedCount += 1;
    }
  }

  if (migratedMap.size === 0) {
    return {
      totalFound: mediaRows.length,
      migratedCount: 0,
      updatedRefsCount: 0,
      failedCount,
    };
  }

  let updatedRefsCount = 0;
  const nowIso = new Date().toISOString();

  const { data: meals } = await supabase
    .from('meal_logs')
    .select('id, photo_url')
    .eq('user_id', uid);
  for (const d of meals || []) {
    const replacement = migratedMap.get(String(d.photo_url || ''));
    if (replacement) {
      await supabase.from('meal_logs').update({ photo_url: replacement, updated_at: nowIso }).eq('id', d.id);
      updatedRefsCount += 1;
    }
  }

  const { data: recipes } = await supabase
    .from('recipes')
    .select('id, photo_url')
    .eq('owner_id', uid);
  for (const d of recipes || []) {
    const replacement = migratedMap.get(String(d.photo_url || ''));
    if (replacement) {
      await supabase.from('recipes').update({ photo_url: replacement, updated_at: nowIso }).eq('id', d.id);
      updatedRefsCount += 1;
    }
  }

  const { data: checkIns } = await supabase
    .from('weekly_check_ins')
    .select('id, front_photo_id, side_photo_id, back_photo_id')
    .eq('user_id', uid);
  for (const row of checkIns || []) {
    const patch: Record<string, unknown> = {};
    if (row.front_photo_id && migratedMap.has(row.front_photo_id)) {
      patch.front_photo_id = migratedMap.get(row.front_photo_id);
    }
    if (row.side_photo_id && migratedMap.has(row.side_photo_id)) {
      patch.side_photo_id = migratedMap.get(row.side_photo_id);
    }
    if (row.back_photo_id && migratedMap.has(row.back_photo_id)) {
      patch.back_photo_id = migratedMap.get(row.back_photo_id);
    }
    if (Object.keys(patch).length > 0) {
      patch.updated_at = nowIso;
      await supabase.from('weekly_check_ins').update(patch).eq('id', row.id);
      updatedRefsCount += Object.keys(patch).length - 1;
    }
  }

  let migratedCount = 0;
  for (const row of mediaRows as Array<{ id: string }>) {
    if (migratedMap.has(row.id)) {
      await supabase.from('media').delete().eq('id', row.id);
      migratedCount += 1;
    }
  }

  return {
    totalFound: mediaRows.length,
    migratedCount,
    updatedRefsCount,
    failedCount,
  };
}
