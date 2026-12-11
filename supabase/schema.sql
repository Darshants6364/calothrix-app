-- ============================================================================
-- CALOTHRIX — Complete Fresh Supabase PostgreSQL + RLS + Storage Schema
-- Run once in Supabase Dashboard -> SQL Editor (idempotent & safe to re-run).
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================================
-- 1. Core Tables
-- ============================================================================

create table if not exists public.admins (
  uid text primary key,
  email text,
  name text,
  created_at timestamptz not null default now()
);

create table if not exists public.users (
  uid text primary key,
  display_name text not null default 'Athlete',
  photo_url text default '',
  role text not null default 'client',
  active_mode text not null default 'client',
  referral_code text,
  referral_trainer_id text,
  trainer_bio text,
  appearance text default 'system',
  units text default 'metric',
  onboarding_completed boolean not null default false,
  onboarding_source text,
  goal text default 'maintain',
  progress_rate text,
  activity_level text default 'moderately_active',
  training_type text,
  workout_duration_min integer,
  daily_steps_avg integer,
  body_fat_pct double precision,
  birth_year integer,
  sex text default 'other',
  weight_kg double precision,
  target_weight_kg double precision,
  height_cm double precision,
  diet_type text,
  training_place text,
  training_days_per_week integer,
  injuries text,
  bmr integer,
  tdee integer,
  calorie_target integer,
  protein_target integer,
  carbs_target integer,
  fat_target integer,
  fiber_target_g integer,
  calculation_version text,
  accepted_invite_id text,
  trainer_accepted_at timestamptz,
  streak_days integer default 0,
  is_pro boolean not null default false,
  pro_plan text not null default 'free',
  pro_trial_used boolean not null default false,
  pro_trial_expires_at timestamptz,
  pro_payment_ref text,
  pro_plan_source text,
  coach_alerts boolean,
  active_trainer_id text,
  meal_slots jsonb,
  water_goal_ml integer,
  rest_timer_muted boolean,
  dpdp_consent_at timestamptz,
  dpdp_consent_version text,
  notification_prefs jsonb,
  timezone text default 'Asia/Kolkata',
  experience_level text,
  equipment_profile text,
  preferred_workout_days jsonb,
  muscle_priorities jsonb,
  food_allergies jsonb,
  disliked_foods jsonb,
  available_ingredients jsonb,
  budget_preference text,
  daily_food_budget_inr integer,
  nutrition_experience_level text,
  meals_per_day_preference integer,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_private_info (
  uid text primary key,
  email text default '',
  payout_upi text default '',
  phone text default '',
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_config (
  id text primary key,
  free_ai_scans_per_week integer default 3,
  free_history_days integer default 30,
  free_plan_count integer default 2,
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.trainer_codes (
  code text primary key,
  trainer_uid text not null,
  trainer_name text not null default 'Coach',
  trainer_photo_url text default '',
  specialty text default '',
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.invite_previews (
  preview_id text primary key,
  invite_id text not null,
  trainer_uid text not null,
  trainer_name text not null default 'Coach',
  trainer_photo_url text default '',
  specialty text default '',
  referral_code text not null default '',
  for_role text not null default 'client',
  expires_at text,
  status text not null default 'pending',
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.trainer_links (
  id text primary key,
  trainer_id text not null,
  trainer_name text not null default 'Coach',
  client_id text not null,
  client_name text not null default 'Client',
  client_photo_url text default '',
  client_goal text,
  status text not null default 'active',
  share_food boolean not null default true,
  share_workouts boolean not null default true,
  share_weight boolean not null default true,
  share_photos boolean not null default false,
  attention_status text default 'none',
  attention_reason text,
  dismissed_alerts jsonb default '[]'::jsonb,
  adherence_pct double precision,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.trainer_notes (
  id text primary key,
  trainer_id text not null,
  client_id text not null,
  content text not null default '',
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pending_invites (
  id text primary key,
  trainer_id text not null,
  trainer_name text,
  client_name text not null default '',
  contact text not null default '',
  referral_code text not null default '',
  invite_token text,
  expires_at text,
  accepted_by text,
  accepted_at timestamptz,
  status text not null default 'pending',
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.foods (
  id text primary key,
  owner_id text not null default '',
  name text not null,
  brand text,
  serving_label text not null default '1 serving',
  serving_grams double precision not null default 100,
  calories double precision not null default 0,
  protein double precision not null default 0,
  carbs double precision not null default 0,
  fat double precision not null default 0,
  fiber double precision,
  per_100g jsonb,
  household_measures jsonb,
  verified boolean not null default false,
  preparation_state text,
  reliability_label text,
  category text,
  barcode text,
  is_favorite boolean default false,
  description text,
  source text default 'Calothrix Curated',
  source_code text,
  quality_status text not null default 'verified',
  default_unit text,
  scientific_name text,
  micronutrients jsonb not null default '{}'::jsonb,
  deleted_at timestamptz,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.exercises (
  id text primary key,
  owner_id text,
  name text not null,
  aliases jsonb,
  muscle_group text not null default 'Full body',
  category text,
  primary_muscle text,
  target_muscles jsonb not null default '[]'::jsonb,
  difficulty text not null default 'Beginner',
  secondary_muscles text default '',
  secondary_muscle_list jsonb,
  equipment text not null default 'Bodyweight',
  movement_pattern text,
  starting_position text,
  instructions jsonb not null default '[]'::jsonb,
  breathing_guidance text,
  common_mistakes jsonb not null default '[]'::jsonb,
  safety_guidance text,
  alternatives jsonb,
  clip_id text,
  male_video_ref text,
  female_video_ref text,
  front_view_ref text,
  side_view_ref text,
  trainer_video_url text,
  verification_status text default 'verified',
  anatomy_accurate_verified boolean default false,
  movement_accurate_verified boolean default false,
  reviewed_by text,
  reviewed_at text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.meal_logs (
  id text primary key,
  user_id text not null,
  trainer_id text,
  shared_with_trainer boolean not null default true,
  log_date text not null,
  meal_slot text not null,
  slot_label text,
  meal_time text,
  food_name text not null default '',
  serving_label text,
  quantity double precision default 1,
  calories double precision not null default 0,
  protein double precision not null default 0,
  carbs double precision not null default 0,
  fat double precision not null default 0,
  fiber double precision,
  preparation_state text,
  reliability_label text,
  source text not null default 'manual',
  status text not null default 'logged',
  is_estimate boolean default false,
  matched_food_id text,
  grams double precision,
  client_request_id text,
  replaced_planned_food text,
  photo_url text,
  coach_note text,
  trainer_comment text,
  trainer_comment_at timestamptz,
  trainer_comment_by text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.saved_meals (
  id text primary key,
  user_id text not null,
  name text not null,
  default_slot text not null default 'lunch',
  items jsonb not null default '[]'::jsonb,
  total_calories double precision not null default 0,
  total_protein double precision not null default 0,
  total_carbs double precision not null default 0,
  total_fat double precision not null default 0,
  total_fiber double precision,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.water_logs (
  id text primary key,
  user_id text not null,
  log_date text not null,
  glasses integer not null default 0,
  amount_ml integer default 0,
  goal_ml integer,
  last_added_ml integer,
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.recipes (
  id text primary key,
  owner_id text not null,
  title text not null,
  photo_url text,
  servings integer not null default 1,
  prep_min integer,
  cook_min integer,
  mode text,
  calories double precision not null default 0,
  protein double precision not null default 0,
  carbs double precision not null default 0,
  fat double precision not null default 0,
  ingredients jsonb not null default '[]'::jsonb,
  ingredient_items jsonb,
  steps jsonb not null default '[]'::jsonb,
  youtube_url text,
  tags jsonb default '[]'::jsonb,
  is_public boolean not null default false,
  yield_factor double precision not null default 1.0,
  retention_mode text default 'standard',
  cooked_total_grams double precision,
  fiber double precision,
  is_estimated_nutrition boolean not null default true,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.recipe_bookmarks (
  id text primary key,
  user_id text not null,
  recipe_id text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.workout_plans (
  id text primary key,
  owner_id text not null,
  trainer_id text,
  client_id text,
  title text not null,
  folder text,
  goal_tag text,
  level text,
  weeks_count integer not null default 4,
  start_date text,
  is_template boolean not null default false,
  status text not null default 'active',
  days jsonb not null default '[]'::jsonb,
  version_meta jsonb,
  intelligence_meta jsonb,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.diet_plans (
  id text primary key,
  owner_id text not null,
  trainer_id text,
  client_id text,
  title text not null,
  target_kcal integer not null default 2000,
  target_protein integer,
  target_carbs integer,
  target_fat integer,
  target_fiber_g integer,
  is_vegetarian boolean not null default false,
  folder text,
  start_date text,
  is_template boolean not null default false,
  status text not null default 'active',
  days jsonb not null default '[]'::jsonb,
  version_meta jsonb,
  intelligence_meta jsonb,
  trainer_permissions jsonb,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workout_sessions (
  id text primary key,
  user_id text not null,
  trainer_id text,
  shared_with_trainer boolean not null default true,
  plan_id text,
  title text not null default 'Workout Session',
  session_date text not null,
  duration_sec integer not null default 0,
  total_volume_kg double precision not null default 0,
  prs_count integer not null default 0,
  exercises jsonb not null default '[]'::jsonb,
  notes text,
  trainer_comment text,
  trainer_comment_at timestamptz,
  trainer_comment_by text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.progress_logs (
  id text primary key,
  user_id text not null,
  trainer_id text,
  shared_with_trainer boolean not null default true,
  log_date text not null,
  weight_kg double precision not null default 0,
  waist_cm double precision,
  chest_cm double precision,
  arms_cm double precision,
  notes text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.weekly_check_ins (
  id text primary key,
  user_id text not null,
  trainer_id text,
  shared_with_trainer boolean not null default true,
  week_number integer not null default 1,
  weight_kg double precision not null default 0,
  waist_cm double precision,
  energy_level integer not null default 3,
  mood text default 'good',
  front_photo_id text default '',
  side_photo_id text default '',
  back_photo_id text default '',
  note text default '',
  reviewed_by_trainer boolean default false,
  trainer_comment text,
  trainer_comment_at timestamptz,
  trainer_comment_by text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_adherence (
  id text primary key,
  user_id text not null,
  date text not null,
  workout_done boolean not null default false,
  calorie_hit boolean not null default false,
  protein_hit boolean not null default false,
  food_logged boolean not null default false,
  weight_logged boolean default false,
  calories_consumed double precision,
  protein_consumed double precision,
  last_active timestamptz,
  trainer_id text default '',
  shared_with_trainer boolean not null default true,
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.media (
  id text primary key,
  owner_id text not null,
  category text not null,
  storage_path text,
  download_url text,
  data_url text,
  mime_type text,
  size_bytes integer,
  shared_with_trainer boolean not null default false,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_threads (
  id text primary key,
  trainer_id text not null,
  client_id text not null,
  trainer_name text not null default 'Coach',
  client_name text not null default 'Client',
  last_message text default '',
  last_message_at timestamptz,
  unread_for_trainer integer not null default 0,
  unread_for_client integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id text primary key,
  thread_id text not null references public.chat_threads(id) on delete cascade,
  trainer_id text,
  client_id text,
  sender_id text not null,
  content text not null default '',
  attachment_type text not null default 'none',
  attachment_label text,
  attachment_meta text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id text primary key,
  user_id text not null,
  sender_id text not null default '',
  category text not null default 'system',
  title text not null,
  body text not null default '',
  read boolean not null default false,
  target_view text,
  related_id text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notification_rate_limits (
  sender_id text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.commission_ledger (
  id text primary key,
  trainer_id text not null,
  client_name text not null default '',
  joined_label text default '',
  plan_name text default '',
  amount_inr double precision not null default 0,
  commission_inr double precision not null default 0,
  status text not null default 'Active',
  month_label text default '',
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_scans (
  id text primary key,
  user_id text not null,
  trainer_id text,
  scan_type text not null,
  model text not null default '',
  item_count integer not null default 0,
  unmatched_foods jsonb,
  prompt_tokens integer default 0,
  output_tokens integer default 0,
  estimated_cost_usd double precision default 0,
  estimated_cost_inr double precision not null default 0,
  latency_ms integer default 0,
  status text default 'success',
  quota_consumed boolean default false,
  error_code integer,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.ai_assistant_threads (
  id text primary key,
  user_id text not null,
  title text not null default 'New chat',
  topic_focus text not null default 'general',
  last_message text default '',
  message_count integer not null default 0,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_assistant_messages (
  id text primary key,
  thread_id text not null references public.ai_assistant_threads(id) on delete cascade,
  user_id text not null,
  role text not null,
  content text not null,
  topic_focus text,
  known_facts_used jsonb,
  estimates_note text,
  missing_info_questions jsonb,
  suggested_follow_ups jsonb,
  draft jsonb,
  draft_status text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.weekly_summaries (
  id text primary key,
  user_id text not null,
  trainer_id text,
  shared_with_trainer boolean default true,
  week_key text not null,
  period_start text,
  period_end text,
  previous_period_start text,
  previous_period_end text,
  timezone text,
  decision text,
  approval_status text not null default 'pending',
  trigger_source text,
  headline text,
  summary text,
  metrics jsonb,
  nutrition_adaptation jsonb,
  workout_adaptation jsonb,
  proposed_diet_plan_id text,
  proposed_workout_plan_id text,
  previous_diet_plan_id text,
  previous_workout_plan_id text,
  data_reliability text,
  incomplete_logging_days integer default 0,
  missing_data_notices jsonb,
  warnings jsonb,
  reviewed_by text,
  reviewed_at text,
  rejection_reason text,
  ai_model text,
  prompt_version text,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.plan_revisions (
  id text primary key,
  user_id text not null,
  trainer_id text,
  plan_type text not null,
  plan_id text not null,
  previous_plan_id text,
  weekly_summary_id text,
  version integer not null default 1,
  action text not null,
  actor_id text not null,
  actor_role text not null,
  summary text,
  changes jsonb,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.weekly_adaptation_jobs (
  id text primary key,
  job_id text not null,
  user_id text not null,
  trainer_id text,
  week_key text not null,
  timezone text,
  trigger_source text,
  status text not null default 'running',
  attempts integer not null default 0,
  max_attempts integer not null default 3,
  lock_owner text,
  lock_expires_at text,
  next_retry_at text,
  last_error text,
  summary_id text,
  failure_notified boolean default false,
  extra jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.food_sources (
  code text primary key,
  name text not null,
  description text default '',
  priority integer not null default 10,
  created_at timestamptz not null default now()
);

create table if not exists public.food_nutrients (
  food_id text primary key references public.foods(id) on delete cascade,
  calcium_mg double precision,
  iron_mg double precision,
  zinc_mg double precision,
  sodium_mg double precision,
  potassium_mg double precision,
  magnesium_mg double precision,
  vitamin_a_ug double precision,
  vitamin_c_mg double precision,
  vitamin_d_ug double precision,
  folate_ug double precision,
  free_sugar_g double precision,
  saturated_fat_g double precision,
  cholesterol_mg double precision,
  extra jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.food_aliases (
  id text primary key,
  food_id text not null references public.foods(id) on delete cascade,
  alias text not null,
  language_hint text,
  source text not null default 'dataset',
  usage_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.food_portions (
  id text primary key,
  food_id text not null references public.foods(id) on delete cascade,
  label text not null,
  grams double precision not null,
  is_default boolean not null default false,
  density_g_per_ml double precision,
  created_at timestamptz not null default now()
);

create table if not exists public.food_versions (
  id text primary key,
  food_id text not null references public.foods(id) on delete cascade,
  version_num integer not null default 1,
  snapshot jsonb not null default '{}'::jsonb,
  changed_by text,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.barcode_products (
  barcode text primary key,
  food_id text references public.foods(id) on delete set null,
  name text not null,
  brand text default '',
  serving_label text not null default '100 g',
  serving_grams double precision not null default 100,
  calories double precision not null default 0,
  protein double precision not null default 0,
  carbs double precision not null default 0,
  fat double precision not null default 0,
  fiber double precision,
  per_100g jsonb,
  source text not null default 'openfoodfacts',
  quality_status text not null default 'pending_validation',
  raw_payload jsonb,
  fetched_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.food_favorites (
  id text primary key,
  user_id text not null,
  food_id text not null,
  preferred_portion_label text,
  preferred_grams double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.food_recents (
  id text primary key,
  user_id text not null,
  food_id text not null,
  last_portion_label text,
  last_grams double precision,
  use_count integer not null default 1,
  last_used_at timestamptz not null default now()
);

create table if not exists public.food_search_analytics (
  id text primary key,
  user_id text,
  raw_query text not null,
  normalized_query text not null,
  resolved_food_id text,
  resolution_layer text,
  confidence double precision,
  was_ai_fallback boolean not null default false,
  confirmed_by_user boolean not null default false,
  latency_ms integer,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 2. Indexes
-- ============================================================================

create index if not exists idx_trainer_codes_trainer on public.trainer_codes (trainer_uid);
create index if not exists idx_invite_previews_trainer on public.invite_previews (trainer_uid);
create index if not exists idx_trainer_links_trainer on public.trainer_links (trainer_id, status);
create index if not exists idx_trainer_links_client on public.trainer_links (client_id, status);
create index if not exists idx_trainer_notes_pair on public.trainer_notes (trainer_id, client_id);
create index if not exists idx_pending_invites_trainer on public.pending_invites (trainer_id, status);
create index if not exists idx_foods_owner_verified on public.foods (owner_id, verified);
create index if not exists idx_foods_owner_category on public.foods (owner_id, category);
create index if not exists idx_foods_barcode on public.foods (barcode) where barcode is not null;
create index if not exists idx_foods_name_trgm on public.foods using gin (name gin_trgm_ops);
create index if not exists idx_food_aliases_food_id on public.food_aliases (food_id);
create index if not exists idx_food_aliases_alias_trgm on public.food_aliases using gin (alias gin_trgm_ops);
create index if not exists idx_food_portions_food_id on public.food_portions (food_id);
create unique index if not exists idx_food_favorites_user_food on public.food_favorites (user_id, food_id);
create unique index if not exists idx_food_recents_user_food on public.food_recents (user_id, food_id);
create index if not exists idx_food_search_analytics_user on public.food_search_analytics (user_id, created_at desc);
create index if not exists idx_exercises_owner_verified on public.exercises (owner_id, verification_status);
create index if not exists idx_meal_logs_user_date on public.meal_logs (user_id, log_date desc);
create unique index if not exists idx_meal_logs_client_request_uid on public.meal_logs (user_id, client_request_id) where client_request_id is not null;
create index if not exists idx_saved_meals_user on public.saved_meals (user_id);
create index if not exists idx_water_logs_user_date on public.water_logs (user_id, log_date desc);
create index if not exists idx_recipes_owner on public.recipes (owner_id);
create index if not exists idx_recipe_bookmarks_user on public.recipe_bookmarks (user_id);
create index if not exists idx_workout_plans_owner on public.workout_plans (owner_id, status);
create index if not exists idx_workout_plans_trainer on public.workout_plans (trainer_id);
create index if not exists idx_diet_plans_owner on public.diet_plans (owner_id, status);
create index if not exists idx_diet_plans_trainer on public.diet_plans (trainer_id);
create index if not exists idx_workout_sessions_user_date on public.workout_sessions (user_id, session_date desc);
create index if not exists idx_progress_logs_user_date on public.progress_logs (user_id, log_date desc);
create index if not exists idx_weekly_check_ins_user_created on public.weekly_check_ins (user_id, created_at desc);
create index if not exists idx_daily_adherence_user_date on public.daily_adherence (user_id, date desc);
create index if not exists idx_media_owner on public.media (owner_id, category);
create index if not exists idx_chat_threads_trainer on public.chat_threads (trainer_id, updated_at desc);
create index if not exists idx_chat_threads_client on public.chat_threads (client_id, updated_at desc);
create index if not exists idx_chat_messages_thread on public.chat_messages (thread_id, created_at asc);
create index if not exists idx_notifications_user on public.notifications (user_id, created_at desc);
create index if not exists idx_commission_ledger_trainer on public.commission_ledger (trainer_id, created_at desc);
create index if not exists idx_ai_scans_user_created on public.ai_scans (user_id, created_at desc);
create index if not exists idx_ai_assistant_threads_user on public.ai_assistant_threads (user_id, updated_at desc);
create index if not exists idx_ai_assistant_messages_thread on public.ai_assistant_messages (thread_id, created_at asc);
create index if not exists idx_weekly_summaries_user_created on public.weekly_summaries (user_id, created_at desc);
create index if not exists idx_plan_revisions_user on public.plan_revisions (user_id, created_at desc);
create index if not exists idx_weekly_jobs_user_week on public.weekly_adaptation_jobs (user_id, week_key);

-- ============================================================================
-- 3. Updated-at Triggers & Billing Privilege Protection
-- ============================================================================

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'users', 'user_private_info', 'app_config', 'trainer_codes', 'invite_previews',
    'trainer_links', 'trainer_notes', 'pending_invites', 'foods', 'exercises',
    'meal_logs', 'saved_meals', 'water_logs', 'recipes', 'workout_plans',
    'diet_plans', 'workout_sessions', 'progress_logs', 'weekly_check_ins',
    'daily_adherence', 'media', 'chat_threads', 'notifications',
    'notification_rate_limits', 'commission_ledger', 'ai_assistant_threads',
    'weekly_summaries', 'weekly_adaptation_jobs'
  ] loop
    execute format('drop trigger if exists trg_%I_updated_at on public.%I', tbl, tbl);
    execute format(
      'create trigger trg_%I_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      tbl, tbl
    );
  end loop;
end;
$$;

create or replace function public.protect_user_privileged_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role' or auth.uid() is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.is_pro := false;
    new.pro_plan := 'free';
    new.pro_trial_used := false;
    new.pro_trial_expires_at := null;
    new.pro_payment_ref := null;
    new.pro_plan_source := null;
    new.referral_trainer_id := null;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    new.is_pro := old.is_pro;
    new.pro_plan := old.pro_plan;
    new.pro_trial_used := old.pro_trial_used;
    new.pro_trial_expires_at := old.pro_trial_expires_at;
    new.pro_payment_ref := old.pro_payment_ref;
    new.pro_plan_source := old.pro_plan_source;
    new.referral_trainer_id := old.referral_trainer_id;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_users_protect_privileged on public.users;
create trigger trg_users_protect_privileged
  before insert or update on public.users
  for each row execute function public.protect_user_privileged_fields();

-- ============================================================================
-- 4. Security Helper Functions
-- ============================================================================

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1 from public.admins a where a.uid = auth.uid()::text
    );
$$;

create or replace function public.is_active_trainer_of(target_client_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.trainer_links tl
      where tl.trainer_id = auth.uid()::text
        and tl.client_id = target_client_id
        and tl.status = 'active'
    );
$$;

create or replace function public.client_shares_scope(target_client_id text, scope_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.trainer_links tl
      where tl.trainer_id = auth.uid()::text
        and tl.client_id = target_client_id
        and tl.status = 'active'
        and (
          (scope_name = 'food' and tl.share_food = true)
          or (scope_name = 'workouts' and tl.share_workouts = true)
          or (scope_name = 'weight' and tl.share_weight = true)
          or (scope_name = 'photos' and tl.share_photos = true)
        )
    );
$$;

-- ============================================================================
-- 5. Enable Row Level Security & Policies
-- ============================================================================

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'admins', 'users', 'user_private_info', 'app_config', 'trainer_codes',
    'invite_previews', 'trainer_links', 'trainer_notes', 'pending_invites',
    'foods', 'food_sources', 'food_nutrients', 'food_aliases', 'food_portions',
    'food_versions', 'barcode_products', 'food_favorites', 'food_recents',
    'food_search_analytics', 'exercises', 'meal_logs', 'saved_meals', 'water_logs', 'recipes',
    'recipe_bookmarks', 'workout_plans', 'diet_plans', 'workout_sessions',
    'progress_logs', 'weekly_check_ins', 'daily_adherence', 'media',
    'chat_threads', 'chat_messages', 'notifications', 'notification_rate_limits',
    'commission_ledger', 'ai_scans', 'ai_assistant_threads',
    'ai_assistant_messages', 'weekly_summaries', 'plan_revisions',
    'weekly_adaptation_jobs'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
  end loop;
end;
$$;

drop policy if exists "admins_self_select" on public.admins;
create policy "admins_self_select" on public.admins for select
  using (auth.uid()::text = uid);

drop policy if exists "users_select" on public.users;
create policy "users_select" on public.users for select
  using (
    auth.uid()::text = uid
    or public.is_active_trainer_of(uid)
    or public.is_admin()
  );
drop policy if exists "users_insert" on public.users;
create policy "users_insert" on public.users for insert
  with check (auth.uid()::text = uid);
drop policy if exists "users_update" on public.users;
create policy "users_update" on public.users for update
  using (auth.uid()::text = uid)
  with check (auth.uid()::text = uid);
drop policy if exists "users_delete" on public.users;
create policy "users_delete" on public.users for delete
  using (auth.uid()::text = uid);

drop policy if exists "private_info_owner" on public.user_private_info;
create policy "private_info_owner" on public.user_private_info for all
  using (auth.uid()::text = uid)
  with check (auth.uid()::text = uid);

drop policy if exists "app_config_read" on public.app_config;
create policy "app_config_read" on public.app_config for select
  using (auth.uid() is not null);
drop policy if exists "app_config_admin_write" on public.app_config;
create policy "app_config_admin_write" on public.app_config for all
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists "trainer_codes_select" on public.trainer_codes;
create policy "trainer_codes_select" on public.trainer_codes for select
  using (auth.uid() is not null);
drop policy if exists "trainer_codes_owner_write" on public.trainer_codes;
create policy "trainer_codes_owner_write" on public.trainer_codes for all
  using (auth.uid()::text = trainer_uid)
  with check (auth.uid()::text = trainer_uid);

drop policy if exists "invite_previews_trainer" on public.invite_previews;
create policy "invite_previews_trainer" on public.invite_previews for all
  using (auth.uid()::text = trainer_uid)
  with check (auth.uid()::text = trainer_uid);

drop policy if exists "trainer_links_select" on public.trainer_links;
create policy "trainer_links_select" on public.trainer_links for select
  using (
    auth.uid()::text = trainer_id
    or auth.uid()::text = client_id
    or public.is_admin()
  );
drop policy if exists "trainer_links_insert" on public.trainer_links;
create policy "trainer_links_insert" on public.trainer_links for insert
  with check (auth.uid()::text = trainer_id or auth.uid()::text = client_id);
drop policy if exists "trainer_links_update" on public.trainer_links;
create policy "trainer_links_update" on public.trainer_links for update
  using (auth.uid()::text = trainer_id or auth.uid()::text = client_id)
  with check (auth.uid()::text = trainer_id or auth.uid()::text = client_id);
drop policy if exists "trainer_links_delete" on public.trainer_links;
create policy "trainer_links_delete" on public.trainer_links for delete
  using (auth.uid()::text = trainer_id or auth.uid()::text = client_id);

drop policy if exists "trainer_notes_owner" on public.trainer_notes;
create policy "trainer_notes_owner" on public.trainer_notes for all
  using (auth.uid()::text = trainer_id)
  with check (auth.uid()::text = trainer_id);

drop policy if exists "pending_invites_select" on public.pending_invites;
create policy "pending_invites_select" on public.pending_invites for select
  using (auth.uid()::text = trainer_id or public.is_admin());
drop policy if exists "pending_invites_write" on public.pending_invites;
create policy "pending_invites_write" on public.pending_invites for all
  using (auth.uid()::text = trainer_id)
  with check (auth.uid()::text = trainer_id);

drop policy if exists "foods_select" on public.foods;
create policy "foods_select" on public.foods for select
  using (
    deleted_at is null and auth.uid() is not null and (
      owner_id = auth.uid()::text
      or verified = true
      or (owner_id = 'system' and quality_status in ('verified', 'needs_review'))
      or public.is_admin()
    )
  );
drop policy if exists "foods_write" on public.foods;
create policy "foods_write" on public.foods for all
  using (owner_id = auth.uid()::text or public.is_admin())
  with check (owner_id = auth.uid()::text or public.is_admin());

drop policy if exists "food_sources_read" on public.food_sources;
create policy "food_sources_read" on public.food_sources for select
  using (auth.uid() is not null);
drop policy if exists "food_nutrients_read" on public.food_nutrients;
create policy "food_nutrients_read" on public.food_nutrients for select
  using (auth.uid() is not null);
drop policy if exists "food_aliases_read" on public.food_aliases;
create policy "food_aliases_read" on public.food_aliases for select
  using (auth.uid() is not null);
drop policy if exists "food_portions_read" on public.food_portions;
create policy "food_portions_read" on public.food_portions for select
  using (auth.uid() is not null);
drop policy if exists "food_versions_admin_read" on public.food_versions;
create policy "food_versions_admin_read" on public.food_versions for select
  using (public.is_admin());
drop policy if exists "barcode_products_read" on public.barcode_products;
create policy "barcode_products_read" on public.barcode_products for select
  using (auth.uid() is not null);
drop policy if exists "food_favorites_owner" on public.food_favorites;
create policy "food_favorites_owner" on public.food_favorites for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);
drop policy if exists "food_recents_owner" on public.food_recents;
create policy "food_recents_owner" on public.food_recents for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);
drop policy if exists "food_search_analytics_owner" on public.food_search_analytics;
create policy "food_search_analytics_owner" on public.food_search_analytics for all
  using (auth.uid()::text = user_id or public.is_admin())
  with check (auth.uid()::text = user_id);

drop policy if exists "exercises_select" on public.exercises;
create policy "exercises_select" on public.exercises for select
  using (
    auth.uid() is not null and (
      owner_id = auth.uid()::text
      or verification_status = 'verified'
      or public.is_admin()
    )
  );
drop policy if exists "exercises_write" on public.exercises;
create policy "exercises_write" on public.exercises for all
  using (owner_id = auth.uid()::text or public.is_admin())
  with check (owner_id = auth.uid()::text or public.is_admin());

drop policy if exists "meal_logs_select" on public.meal_logs;
create policy "meal_logs_select" on public.meal_logs for select
  using (
    auth.uid()::text = user_id
    or (shared_with_trainer = true and public.client_shares_scope(user_id, 'food'))
  );
drop policy if exists "meal_logs_write" on public.meal_logs;
create policy "meal_logs_write" on public.meal_logs for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "saved_meals_owner" on public.saved_meals;
create policy "saved_meals_owner" on public.saved_meals for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "water_logs_select" on public.water_logs;
create policy "water_logs_select" on public.water_logs for select
  using (
    auth.uid()::text = user_id
    or public.client_shares_scope(user_id, 'food')
  );
drop policy if exists "water_logs_write" on public.water_logs;
create policy "water_logs_write" on public.water_logs for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "recipes_select" on public.recipes;
create policy "recipes_select" on public.recipes for select
  using (
    auth.uid() is not null and (
      owner_id = auth.uid()::text
      or is_public = true
      or public.is_active_trainer_of(owner_id)
      or public.is_admin()
    )
  );
drop policy if exists "recipes_write" on public.recipes;
create policy "recipes_write" on public.recipes for all
  using (owner_id = auth.uid()::text or public.is_admin())
  with check (owner_id = auth.uid()::text or public.is_admin());

drop policy if exists "recipe_bookmarks_owner" on public.recipe_bookmarks;
create policy "recipe_bookmarks_owner" on public.recipe_bookmarks for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "workout_plans_select" on public.workout_plans;
create policy "workout_plans_select" on public.workout_plans for select
  using (
    auth.uid() is not null and (
      owner_id = auth.uid()::text
      or trainer_id = auth.uid()::text
      or client_id = auth.uid()::text
      or public.is_active_trainer_of(owner_id)
      or is_template = true
    )
  );
drop policy if exists "workout_plans_write" on public.workout_plans;
create policy "workout_plans_write" on public.workout_plans for all
  using (
    (owner_id = auth.uid()::text and coalesce(trainer_id, '') = '')
    or trainer_id = auth.uid()::text
  )
  with check (
    (owner_id = auth.uid()::text and coalesce(trainer_id, '') = '')
    or trainer_id = auth.uid()::text
  );

drop policy if exists "diet_plans_select" on public.diet_plans;
create policy "diet_plans_select" on public.diet_plans for select
  using (
    auth.uid() is not null and (
      owner_id = auth.uid()::text
      or trainer_id = auth.uid()::text
      or client_id = auth.uid()::text
      or public.is_active_trainer_of(owner_id)
      or is_template = true
    )
  );
drop policy if exists "diet_plans_write" on public.diet_plans;
create policy "diet_plans_write" on public.diet_plans for all
  using (
    (owner_id = auth.uid()::text and coalesce(trainer_id, '') = '')
    or trainer_id = auth.uid()::text
  )
  with check (
    (owner_id = auth.uid()::text and coalesce(trainer_id, '') = '')
    or trainer_id = auth.uid()::text
  );

drop policy if exists "workout_sessions_select" on public.workout_sessions;
create policy "workout_sessions_select" on public.workout_sessions for select
  using (
    auth.uid()::text = user_id
    or (shared_with_trainer = true and public.client_shares_scope(user_id, 'workouts'))
  );
drop policy if exists "workout_sessions_write" on public.workout_sessions;
create policy "workout_sessions_write" on public.workout_sessions for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "progress_logs_select" on public.progress_logs;
create policy "progress_logs_select" on public.progress_logs for select
  using (
    auth.uid()::text = user_id
    or (shared_with_trainer = true and public.client_shares_scope(user_id, 'weight'))
  );
drop policy if exists "progress_logs_write" on public.progress_logs;
create policy "progress_logs_write" on public.progress_logs for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "weekly_check_ins_select" on public.weekly_check_ins;
create policy "weekly_check_ins_select" on public.weekly_check_ins for select
  using (
    auth.uid()::text = user_id
    or (shared_with_trainer = true and public.client_shares_scope(user_id, 'weight'))
  );
drop policy if exists "weekly_check_ins_write" on public.weekly_check_ins;
create policy "weekly_check_ins_write" on public.weekly_check_ins for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "daily_adherence_select" on public.daily_adherence;
create policy "daily_adherence_select" on public.daily_adherence for select
  using (
    auth.uid()::text = user_id
    or public.is_active_trainer_of(user_id)
  );
drop policy if exists "daily_adherence_write" on public.daily_adherence;
create policy "daily_adherence_write" on public.daily_adherence for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "media_select" on public.media;
create policy "media_select" on public.media for select
  using (
    auth.uid()::text = owner_id
    or (shared_with_trainer = true and public.client_shares_scope(owner_id, 'photos'))
  );
drop policy if exists "media_write" on public.media;
create policy "media_write" on public.media for all
  using (auth.uid()::text = owner_id)
  with check (auth.uid()::text = owner_id);

drop policy if exists "chat_threads_participants" on public.chat_threads;
create policy "chat_threads_participants" on public.chat_threads for all
  using (auth.uid()::text = trainer_id or auth.uid()::text = client_id)
  with check (auth.uid()::text = trainer_id or auth.uid()::text = client_id);

drop policy if exists "chat_messages_participants" on public.chat_messages;
create policy "chat_messages_participants" on public.chat_messages for all
  using (
    exists (
      select 1 from public.chat_threads ct
      where ct.id = chat_messages.thread_id
        and (ct.trainer_id = auth.uid()::text or ct.client_id = auth.uid()::text)
    )
  )
  with check (
    exists (
      select 1 from public.chat_threads ct
      where ct.id = chat_messages.thread_id
        and (ct.trainer_id = auth.uid()::text or ct.client_id = auth.uid()::text)
    )
  );

drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications for select
  using (auth.uid()::text = user_id);
drop policy if exists "notifications_insert" on public.notifications;
create policy "notifications_insert" on public.notifications for insert
  with check (
    auth.uid()::text = user_id
    or (sender_id = auth.uid()::text and public.is_active_trainer_of(user_id))
  );
drop policy if exists "notifications_update" on public.notifications;
create policy "notifications_update" on public.notifications for update
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);
drop policy if exists "notifications_delete" on public.notifications;
create policy "notifications_delete" on public.notifications for delete
  using (auth.uid()::text = user_id);

drop policy if exists "notif_rate_limits_owner" on public.notification_rate_limits;
create policy "notif_rate_limits_owner" on public.notification_rate_limits for all
  using (auth.uid()::text = sender_id)
  with check (auth.uid()::text = sender_id);

drop policy if exists "commission_ledger_select" on public.commission_ledger;
create policy "commission_ledger_select" on public.commission_ledger for select
  using (auth.uid()::text = trainer_id or public.is_admin());

drop policy if exists "ai_scans_select" on public.ai_scans;
create policy "ai_scans_select" on public.ai_scans for select
  using (auth.uid()::text = user_id or public.is_admin());
drop policy if exists "ai_scans_insert" on public.ai_scans;
create policy "ai_scans_insert" on public.ai_scans for insert
  with check (auth.uid()::text = user_id);

drop policy if exists "ai_assistant_threads_owner" on public.ai_assistant_threads;
create policy "ai_assistant_threads_owner" on public.ai_assistant_threads for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "ai_assistant_messages_owner" on public.ai_assistant_messages;
create policy "ai_assistant_messages_owner" on public.ai_assistant_messages for all
  using (auth.uid()::text = user_id)
  with check (auth.uid()::text = user_id);

drop policy if exists "weekly_summaries_select" on public.weekly_summaries;
create policy "weekly_summaries_select" on public.weekly_summaries for select
  using (
    auth.uid()::text = user_id
    or public.is_active_trainer_of(user_id)
  );
drop policy if exists "weekly_summaries_write" on public.weekly_summaries;
create policy "weekly_summaries_write" on public.weekly_summaries for all
  using (
    auth.uid()::text = user_id
    or public.is_active_trainer_of(user_id)
  )
  with check (
    auth.uid()::text = user_id
    or public.is_active_trainer_of(user_id)
  );

drop policy if exists "plan_revisions_select" on public.plan_revisions;
create policy "plan_revisions_select" on public.plan_revisions for select
  using (
    auth.uid()::text = user_id
    or public.is_active_trainer_of(user_id)
  );
drop policy if exists "plan_revisions_insert" on public.plan_revisions;
create policy "plan_revisions_insert" on public.plan_revisions for insert
  with check (
    auth.uid()::text = user_id
    or public.is_active_trainer_of(user_id)
  );

drop policy if exists "weekly_adaptation_jobs_admin" on public.weekly_adaptation_jobs;
create policy "weekly_adaptation_jobs_admin" on public.weekly_adaptation_jobs for select
  using (public.is_admin());

-- ============================================================================
-- 6. Private Storage Bucket & RLS Policies (`calotrix-media`)
-- ============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'calotrix-media',
  'calotrix-media',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760;

drop policy if exists "calotrix_media_owner_select" on storage.objects;
create policy "calotrix_media_owner_select" on storage.objects for select
  using (
    bucket_id = 'calotrix-media'
    and (
      ((storage.foldername(name))[1] = 'users' and (storage.foldername(name))[2] = auth.uid()::text)
      or ((storage.foldername(name))[1] = 'users' and public.client_shares_scope((storage.foldername(name))[2], 'photos'))
    )
  );

drop policy if exists "calotrix_media_owner_insert" on storage.objects;
create policy "calotrix_media_owner_insert" on storage.objects for insert
  with check (
    bucket_id = 'calotrix-media'
    and (storage.foldername(name))[1] = 'users'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "calotrix_media_owner_update" on storage.objects;
create policy "calotrix_media_owner_update" on storage.objects for update
  using (
    bucket_id = 'calotrix-media'
    and (storage.foldername(name))[1] = 'users'
    and (storage.foldername(name))[2] = auth.uid()::text
  )
  with check (
    bucket_id = 'calotrix-media'
    and (storage.foldername(name))[1] = 'users'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "calotrix_media_owner_delete" on storage.objects;
create policy "calotrix_media_owner_delete" on storage.objects for delete
  using (
    bucket_id = 'calotrix-media'
    and (storage.foldername(name))[1] = 'users'
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- ============================================================================
-- 7. Supabase Realtime Publication Setup
-- ============================================================================

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'users', 'trainer_links', 'foods', 'exercises', 'meal_logs', 'saved_meals',
    'water_logs', 'recipes', 'recipe_bookmarks', 'workout_plans', 'diet_plans',
    'workout_sessions', 'progress_logs', 'weekly_check_ins', 'daily_adherence',
    'chat_threads', 'chat_messages', 'notifications', 'ai_assistant_threads',
    'ai_assistant_messages', 'weekly_summaries', 'plan_revisions', 'app_config'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = tbl
    ) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end;
$$;

insert into public.app_config (id, free_ai_scans_per_week, free_history_days, free_plan_count)
values ('global', 3, 30, 2)
on conflict (id) do nothing;
