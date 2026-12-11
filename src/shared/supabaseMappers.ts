/**
 * Shared bidirectional mappers between snake_case Supabase PostgreSQL rows and
 * camelCase Calotrix domain models, plus lightweight timestamp compatibility.
 */

export interface AppTimestamp {
  seconds: number;
  nanoseconds: number;
  toDate: () => Date;
  toMillis: () => number;
  toISOString: () => string;
  toJSON: () => string;
}

export function toAppTimestamp(raw: unknown): AppTimestamp | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  let ms = NaN;
  if (raw instanceof Date) {
    ms = raw.getTime();
  } else if (typeof raw === 'string' || typeof raw === 'number') {
    ms = new Date(raw).getTime();
  } else if (typeof raw === 'object') {
    const rec = raw as { seconds?: number; _seconds?: number; toMillis?: () => number; toDate?: () => Date };
    if (typeof rec.toMillis === 'function') {
      ms = rec.toMillis();
    } else if (typeof rec.toDate === 'function') {
      ms = rec.toDate().getTime();
    } else if (typeof rec.seconds === 'number') {
      ms = rec.seconds * 1000;
    } else if (typeof rec._seconds === 'number') {
      ms = rec._seconds * 1000;
    }
  }
  if (!Number.isFinite(ms)) return undefined;
  const iso = new Date(ms).toISOString();
  const seconds = Math.floor(ms / 1000);
  const nanoseconds = (ms % 1000) * 1_000_000;
  return {
    seconds,
    nanoseconds,
    toDate: () => new Date(ms),
    toMillis: () => ms,
    toISOString: () => iso,
    toJSON: () => iso,
  };
}

export function toIsoOrNull(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return null;
  if (typeof raw === 'string') {
    const ms = new Date(raw).getTime();
    return Number.isFinite(ms) ? new Date(ms).toISOString() : raw;
  }
  if (typeof raw === 'object') {
    const rec = raw as { __serverTimestamp?: boolean; toDate?: () => Date; seconds?: number; _seconds?: number };
    if (rec.__serverTimestamp) return new Date().toISOString();
    if (typeof rec.toDate === 'function') return rec.toDate().toISOString();
    if (typeof rec.seconds === 'number') return new Date(rec.seconds * 1000).toISOString();
    if (typeof rec._seconds === 'number') return new Date(rec._seconds * 1000).toISOString();
  }
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === 'number' && Number.isFinite(raw)) return new Date(raw).toISOString();
  return null;
}

export function serverNowMarker(): { __serverTimestamp: true } {
  return { __serverTimestamp: true };
}

function camelToSnakeKey(key: string): string {
  return key.replace(/([A-Z])/g, (m) => `_${m.toLowerCase()}`);
}

const TIMESTAMP_DOMAIN_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'trainerAcceptedAt',
  'proTrialExpiresAt',
  'dpdpConsentAt',
  'trainerCommentAt',
  'lastMessageAt',
  'lastActive',
  'acceptedAt',
  'windowStart',
]);

/**
 * Known columns per Supabase table so overflow properties fold cleanly into `extra` JSONB
 * and are restored transparently on read.
 */
export const TABLE_COLUMNS: Record<string, ReadonlySet<string>> = {
  users: new Set([
    'uid', 'display_name', 'photo_url', 'role', 'active_mode', 'referral_code',
    'referral_trainer_id', 'trainer_bio', 'appearance', 'units', 'onboarding_completed',
    'onboarding_source', 'goal', 'progress_rate', 'activity_level', 'training_type',
    'workout_duration_min', 'daily_steps_avg', 'body_fat_pct', 'birth_year', 'sex',
    'weight_kg', 'target_weight_kg', 'height_cm', 'diet_type', 'training_place',
    'training_days_per_week', 'injuries', 'bmr', 'tdee', 'calorie_target',
    'protein_target', 'carbs_target', 'fat_target', 'fiber_target_g', 'calculation_version',
    'accepted_invite_id', 'trainer_accepted_at', 'streak_days', 'is_pro', 'pro_plan',
    'pro_trial_used', 'pro_trial_expires_at', 'pro_payment_ref', 'pro_plan_source',
    'coach_alerts', 'active_trainer_id', 'meal_slots', 'water_goal_ml', 'rest_timer_muted',
    'dpdp_consent_at', 'dpdp_consent_version', 'notification_prefs', 'timezone',
    'experience_level', 'equipment_profile', 'preferred_workout_days', 'muscle_priorities',
    'food_allergies', 'disliked_foods', 'available_ingredients', 'budget_preference',
    'daily_food_budget_inr', 'nutrition_experience_level', 'meals_per_day_preference',
    'created_at', 'updated_at',
  ]),
  user_private_info: new Set(['uid', 'email', 'payout_upi', 'phone', 'created_at', 'updated_at']),
  app_config: new Set(['id', 'free_ai_scans_per_week', 'free_history_days', 'free_plan_count', 'updated_at']),
  trainer_codes: new Set(['code', 'trainer_uid', 'trainer_name', 'trainer_photo_url', 'specialty', 'updated_at']),
  invite_previews: new Set([
    'preview_id', 'invite_id', 'trainer_uid', 'trainer_name', 'trainer_photo_url',
    'specialty', 'referral_code', 'for_role', 'expires_at', 'status', 'updated_at',
  ]),
  trainer_links: new Set([
    'id', 'trainer_id', 'trainer_name', 'client_id', 'client_name', 'client_photo_url',
    'client_goal', 'status', 'share_food', 'share_workouts', 'share_weight', 'share_photos',
    'attention_status', 'attention_reason', 'dismissed_alerts', 'adherence_pct',
    'created_at', 'updated_at',
  ]),
  trainer_notes: new Set(['id', 'trainer_id', 'client_id', 'content', 'created_at', 'updated_at']),
  pending_invites: new Set([
    'id', 'trainer_id', 'trainer_name', 'client_name', 'contact', 'referral_code',
    'invite_token', 'expires_at', 'accepted_by', 'accepted_at', 'status', 'created_at', 'updated_at',
  ]),
  foods: new Set([
    'id', 'owner_id', 'name', 'description', 'brand', 'source', 'source_code',
    'quality_status', 'default_unit', 'scientific_name', 'micronutrients',
    'serving_label', 'serving_grams', 'calories', 'protein', 'carbs', 'fat', 'fiber',
    'per_100g', 'household_measures', 'verified', 'preparation_state',
    'reliability_label', 'category', 'barcode', 'is_favorite', 'deleted_at',
    'created_at', 'updated_at',
  ]),
  food_sources: new Set(['code', 'name', 'description', 'priority', 'created_at']),
  food_nutrients: new Set([
    'food_id', 'calcium_mg', 'iron_mg', 'zinc_mg', 'sodium_mg', 'potassium_mg',
    'magnesium_mg', 'vitamin_a_ug', 'vitamin_c_mg', 'vitamin_d_ug', 'folate_ug',
    'free_sugar_g', 'saturated_fat_g', 'cholesterol_mg', 'updated_at',
  ]),
  food_aliases: new Set(['id', 'food_id', 'alias', 'language_hint', 'source', 'usage_count', 'created_at']),
  food_portions: new Set(['id', 'food_id', 'label', 'grams', 'is_default', 'density_g_per_ml', 'created_at']),
  food_versions: new Set(['id', 'food_id', 'version_num', 'snapshot', 'changed_by', 'reason', 'created_at']),
  barcode_products: new Set([
    'barcode', 'food_id', 'name', 'brand', 'serving_label', 'serving_grams',
    'calories', 'protein', 'carbs', 'fat', 'fiber', 'per_100g', 'source',
    'quality_status', 'raw_payload', 'fetched_at', 'updated_at',
  ]),
  food_favorites: new Set(['id', 'user_id', 'food_id', 'preferred_portion_label', 'preferred_grams', 'created_at', 'updated_at']),
  food_recents: new Set(['id', 'user_id', 'food_id', 'last_portion_label', 'last_grams', 'use_count', 'last_used_at']),
  food_search_analytics: new Set([
    'id', 'user_id', 'raw_query', 'normalized_query', 'resolved_food_id',
    'resolution_layer', 'confidence', 'was_ai_fallback', 'confirmed_by_user',
    'latency_ms', 'created_at',
  ]),
  exercises: new Set([
    'id', 'owner_id', 'name', 'aliases', 'muscle_group', 'category', 'primary_muscle',
    'target_muscles', 'difficulty', 'secondary_muscles', 'secondary_muscle_list', 'equipment',
    'movement_pattern', 'starting_position', 'instructions', 'breathing_guidance',
    'common_mistakes', 'safety_guidance', 'alternatives', 'clip_id', 'male_video_ref',
    'female_video_ref', 'front_view_ref', 'side_view_ref', 'trainer_video_url',
    'verification_status', 'anatomy_accurate_verified', 'movement_accurate_verified',
    'reviewed_by', 'reviewed_at', 'created_at', 'updated_at',
  ]),
  meal_logs: new Set([
    'id', 'user_id', 'trainer_id', 'shared_with_trainer', 'log_date', 'meal_slot',
    'slot_label', 'meal_time', 'food_name', 'serving_label', 'grams', 'quantity', 'calories',
    'protein', 'carbs', 'fat', 'fiber', 'preparation_state', 'reliability_label',
    'source', 'status', 'is_estimate', 'matched_food_id', 'replaced_planned_food',
    'photo_url', 'coach_note', 'trainer_comment', 'trainer_comment_at',
    'trainer_comment_by', 'client_request_id', 'created_at', 'updated_at',
  ]),
  saved_meals: new Set([
    'id', 'user_id', 'name', 'default_slot', 'items', 'total_calories',
    'total_protein', 'total_carbs', 'total_fat', 'total_fiber', 'created_at', 'updated_at',
  ]),
  water_logs: new Set(['id', 'user_id', 'log_date', 'glasses', 'amount_ml', 'goal_ml', 'last_added_ml', 'updated_at']),
  recipes: new Set([
    'id', 'owner_id', 'title', 'photo_url', 'servings', 'prep_min', 'cook_min', 'mode',
    'yield_factor', 'retention_mode', 'cooked_total_grams', 'calories', 'protein',
    'carbs', 'fat', 'fiber', 'is_estimated_nutrition', 'ingredients', 'ingredient_items',
    'steps', 'youtube_url', 'tags', 'is_public', 'created_at', 'updated_at',
  ]),
  recipe_bookmarks: new Set(['id', 'user_id', 'recipe_id', 'created_at']),
  workout_plans: new Set([
    'id', 'owner_id', 'trainer_id', 'client_id', 'title', 'folder', 'goal_tag', 'level',
    'weeks_count', 'start_date', 'is_template', 'status', 'days', 'version_meta',
    'intelligence_meta', 'created_at', 'updated_at',
  ]),
  diet_plans: new Set([
    'id', 'owner_id', 'trainer_id', 'client_id', 'title', 'target_kcal', 'target_protein',
    'target_carbs', 'target_fat', 'target_fiber_g', 'is_vegetarian', 'folder', 'start_date',
    'is_template', 'status', 'days', 'version_meta', 'intelligence_meta',
    'trainer_permissions', 'created_at', 'updated_at',
  ]),
  workout_sessions: new Set([
    'id', 'user_id', 'trainer_id', 'shared_with_trainer', 'plan_id', 'title', 'session_date',
    'duration_sec', 'total_volume_kg', 'prs_count', 'exercises', 'notes', 'trainer_comment',
    'trainer_comment_at', 'trainer_comment_by', 'created_at', 'updated_at',
  ]),
  progress_logs: new Set([
    'id', 'user_id', 'trainer_id', 'shared_with_trainer', 'log_date', 'weight_kg',
    'waist_cm', 'chest_cm', 'arms_cm', 'notes', 'created_at', 'updated_at',
  ]),
  weekly_check_ins: new Set([
    'id', 'user_id', 'trainer_id', 'shared_with_trainer', 'week_number', 'weight_kg',
    'waist_cm', 'energy_level', 'mood', 'front_photo_id', 'side_photo_id', 'back_photo_id',
    'note', 'reviewed_by_trainer', 'trainer_comment', 'trainer_comment_at',
    'trainer_comment_by', 'created_at', 'updated_at',
  ]),
  daily_adherence: new Set([
    'id', 'user_id', 'date', 'workout_done', 'calorie_hit', 'protein_hit', 'food_logged',
    'weight_logged', 'calories_consumed', 'protein_consumed', 'last_active', 'trainer_id',
    'shared_with_trainer', 'updated_at',
  ]),
  media: new Set([
    'id', 'owner_id', 'category', 'storage_path', 'download_url', 'data_url', 'mime_type',
    'size_bytes', 'shared_with_trainer', 'created_at', 'updated_at',
  ]),
  chat_threads: new Set([
    'id', 'trainer_id', 'client_id', 'trainer_name', 'client_name', 'last_message',
    'last_message_at', 'unread_for_trainer', 'unread_for_client', 'created_at', 'updated_at',
  ]),
  chat_messages: new Set([
    'id', 'thread_id', 'trainer_id', 'client_id', 'sender_id', 'content',
    'attachment_type', 'attachment_label', 'attachment_meta', 'created_at',
  ]),
  notifications: new Set([
    'id', 'user_id', 'sender_id', 'category', 'title', 'body', 'read', 'target_view',
    'related_id', 'created_at', 'updated_at',
  ]),
  notification_rate_limits: new Set(['sender_id', 'window_start', 'count', 'updated_at']),
  commission_ledger: new Set([
    'id', 'trainer_id', 'client_name', 'joined_label', 'plan_name', 'amount_inr',
    'commission_inr', 'status', 'month_label', 'created_at', 'updated_at',
  ]),
  ai_scans: new Set([
    'id', 'user_id', 'trainer_id', 'scan_type', 'model', 'item_count', 'unmatched_foods',
    'prompt_tokens', 'output_tokens', 'estimated_cost_usd', 'estimated_cost_inr',
    'latency_ms', 'status', 'quota_consumed', 'error_code', 'created_at',
  ]),
  ai_assistant_threads: new Set([
    'id', 'user_id', 'title', 'topic_focus', 'last_message', 'message_count',
    'created_at', 'updated_at',
  ]),
  ai_assistant_messages: new Set([
    'id', 'thread_id', 'user_id', 'role', 'content', 'topic_focus', 'known_facts_used',
    'estimates_note', 'missing_info_questions', 'suggested_follow_ups', 'draft',
    'draft_status', 'created_at',
  ]),
  weekly_summaries: new Set([
    'id', 'user_id', 'trainer_id', 'shared_with_trainer', 'week_key', 'period_start',
    'period_end', 'previous_period_start', 'previous_period_end', 'timezone', 'decision',
    'approval_status', 'trigger_source', 'headline', 'summary', 'metrics',
    'nutrition_adaptation', 'workout_adaptation', 'proposed_diet_plan_id',
    'proposed_workout_plan_id', 'previous_diet_plan_id', 'previous_workout_plan_id',
    'data_reliability', 'incomplete_logging_days', 'missing_data_notices', 'warnings',
    'reviewed_by', 'reviewed_at', 'rejection_reason', 'ai_model', 'prompt_version',
    'created_at', 'updated_at',
  ]),
  plan_revisions: new Set([
    'id', 'user_id', 'trainer_id', 'plan_type', 'plan_id', 'previous_plan_id',
    'weekly_summary_id', 'version', 'action', 'actor_id', 'actor_role', 'summary',
    'changes', 'created_at',
  ]),
  weekly_adaptation_jobs: new Set([
    'id', 'job_id', 'user_id', 'trainer_id', 'week_key', 'timezone', 'trigger_source',
    'status', 'attempts', 'max_attempts', 'lock_owner', 'lock_expires_at',
    'next_retry_at', 'last_error', 'summary_id', 'failure_notified', 'created_at', 'updated_at',
  ]),
};

/**
 * Special camelCase <-> snake_case overrides where standard regex differs (e.g., `per100g`, `calorieTarget` vs numbers).
 */
const DOMAIN_TO_DB_KEY_OVERRIDES: Record<string, string> = {
  per100g: 'per_100g',
  fiberTargetG: 'fiber_target_g',
  targetFiberG: 'target_fiber_g',
};

const DB_TO_DOMAIN_KEY_OVERRIDES: Record<string, string> = {
  per_100g: 'per100g',
  fiber_target_g: 'fiberTargetG',
  target_fiber_g: 'targetFiberG',
};

export function domainKeyToDb(key: string): string {
  return DOMAIN_TO_DB_KEY_OVERRIDES[key] || camelToSnakeKey(key);
}

export function dbKeyToDomain(key: string): string {
  if (DB_TO_DOMAIN_KEY_OVERRIDES[key]) return DB_TO_DOMAIN_KEY_OVERRIDES[key];
  return key.replace(/_([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}

/**
 * Maps a domain object (full or partial update) into a PostgreSQL row payload.
 */
export function domainToRow(
  table: string,
  obj: Record<string, unknown>,
  options?: { idField?: string; idValue?: string }
): Record<string, unknown> {
  const allowedCols = TABLE_COLUMNS[table];
  const row: Record<string, unknown> = {};
  const extra: Record<string, unknown> = {};

  if (options?.idField && options.idValue !== undefined) {
    row[options.idField] = options.idValue;
  }

  for (const [domainKey, rawVal] of Object.entries(obj)) {
    if (rawVal === undefined) continue;
    const dbKey = domainKeyToDb(domainKey);
    const val = TIMESTAMP_DOMAIN_FIELDS.has(domainKey) ? toIsoOrNull(rawVal) : rawVal;
    if (val === undefined) continue;

    if (!allowedCols || allowedCols.has(dbKey)) {
      row[dbKey] = val;
    } else {
      extra[domainKey] = val;
    }
  }

  if (Object.keys(extra).length > 0 && allowedCols) {
    row.extra = extra;
  }

  return row;
}

/**
 * Maps a Supabase PostgreSQL row back to the camelCase domain entity.
 */
export function rowToDomain<T = Record<string, unknown>>(
  table: string,
  row: Record<string, unknown> | null | undefined,
  options?: { timestampStyle?: 'compat' | 'iso' }
): T {
  if (!row || typeof row !== 'object') return row as T;
  const tsStyle = options?.timestampStyle || 'compat';
  const out: Record<string, unknown> = {};

  const extra = row.extra;
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
      if (v !== undefined) out[k] = v;
    }
  }

  for (const [dbKey, rawVal] of Object.entries(row)) {
    if (dbKey === 'extra' || rawVal === null || rawVal === undefined) continue;
    const domainKey = dbKeyToDomain(dbKey);
    if (TIMESTAMP_DOMAIN_FIELDS.has(domainKey)) {
      if (tsStyle === 'iso') {
        const iso = toIsoOrNull(rawVal);
        if (iso) out[domainKey] = iso;
      } else {
        const ts = toAppTimestamp(rawVal);
        out[domainKey] = ts ?? rawVal;
      }
    } else {
      out[domainKey] = rawVal;
    }
  }

  // Ensure string fields expected non-null stay consistent if needed
  if (table === 'users' && out.uid && !out.displayName) {
    out.displayName = 'Athlete';
  }
  return out as T;
}
