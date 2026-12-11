-- ============================================================================
-- Calothrix Canonical English-Only Food Database & Multilingual Query Schema
-- ============================================================================

create extension if not exists pg_trgm;

-- 1. Extend foods table for standardized English canonical food catalog
alter table public.foods
  add column if not exists description text,
  add column if not exists source text default 'Calothrix Curated',
  add column if not exists source_code text,
  add column if not exists quality_status text not null default 'verified',
  add column if not exists default_unit text,
  add column if not exists scientific_name text,
  add column if not exists micronutrients jsonb not null default '{}'::jsonb,
  add column if not exists deleted_at timestamptz;

create index if not exists idx_foods_owner_category on public.foods (owner_id, category);
create index if not exists idx_foods_barcode on public.foods (barcode) where barcode is not null;
create index if not exists idx_foods_name_trgm on public.foods using gin (name gin_trgm_ops);

-- 2. Extend meal_logs for gram weight & idempotent offline sync
alter table public.meal_logs
  add column if not exists grams double precision,
  add column if not exists client_request_id text;

create unique index if not exists idx_meal_logs_client_request_uid
  on public.meal_logs (user_id, client_request_id)
  where client_request_id is not null;

-- 3. Extend recipes for yield factor, moisture loss/gain, fiber & estimated flag
alter table public.recipes
  add column if not exists yield_factor double precision not null default 1.0,
  add column if not exists retention_mode text default 'standard',
  add column if not exists cooked_total_grams double precision,
  add column if not exists fiber double precision,
  add column if not exists is_estimated_nutrition boolean not null default true;

-- 4. Normalized food_sources attribution table
create table if not exists public.food_sources (
  code text primary key,
  name text not null,
  description text default '',
  priority integer not null default 10,
  created_at timestamptz not null default now()
);

insert into public.food_sources (code, name, description, priority) values
  ('IFCT_2017', 'IFCT 2017', 'ICMR-NIN Indian Food Composition Tables 2017', 1),
  ('INDB', 'INDB', 'Indian Nutrient Databank', 2),
  ('CALOTHRIX', 'Calothrix Curated', 'Verified Calothrix Indian dish nutrition profiles', 3),
  ('UK_COFID', 'UK CoFID', 'UK Composition of Foods Integrated Dataset', 4),
  ('USDA', 'USDA', 'USDA Food Composition Tables', 5),
  ('OPENFOODFACTS', 'Open Food Facts', 'Packaged food barcode catalog', 6),
  ('USER', 'User Custom', 'User-created or label-scanned entry', 7)
on conflict (code) do nothing;

-- 5. Normalized food_nutrients (extended micronutrient table)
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

-- 6. Isolated multilingual/transliteration alias mapping index (NEVER duplicates master foods)
create table if not exists public.food_aliases (
  id text primary key,
  food_id text not null references public.foods(id) on delete cascade,
  alias text not null,
  language_hint text,
  source text not null default 'dataset',
  usage_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_food_aliases_food_id on public.food_aliases (food_id);
create index if not exists idx_food_aliases_alias_trgm on public.food_aliases using gin (alias gin_trgm_ops);

-- 7. Household portions & liquid densities per food
create table if not exists public.food_portions (
  id text primary key,
  food_id text not null references public.foods(id) on delete cascade,
  label text not null,
  grams double precision not null,
  is_default boolean not null default false,
  density_g_per_ml double precision,
  created_at timestamptz not null default now()
);

create index if not exists idx_food_portions_food_id on public.food_portions (food_id);

-- 8. Version audit log for food record changes
create table if not exists public.food_versions (
  id text primary key,
  food_id text not null references public.foods(id) on delete cascade,
  version_num integer not null default 1,
  snapshot jsonb not null default '{}'::jsonb,
  changed_by text,
  reason text,
  created_at timestamptz not null default now()
);

-- 9. Barcode product cache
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

-- 10. User favorites & recents (works for canonical system foods & custom foods alike)
create table if not exists public.food_favorites (
  id text primary key,
  user_id text not null,
  food_id text not null,
  preferred_portion_label text,
  preferred_grams double precision,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_food_favorites_user_food
  on public.food_favorites (user_id, food_id);

create table if not exists public.food_recents (
  id text primary key,
  user_id text not null,
  food_id text not null,
  last_portion_label text,
  last_grams double precision,
  use_count integer not null default 1,
  last_used_at timestamptz not null default now()
);

create unique index if not exists idx_food_recents_user_food
  on public.food_recents (user_id, food_id);

-- 11. Isolated search analytics & query-learning store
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

create index if not exists idx_food_search_analytics_user
  on public.food_search_analytics (user_id, created_at desc);

-- ============================================================================
-- Row Level Security Policies
-- ============================================================================

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'food_sources', 'food_nutrients', 'food_aliases', 'food_portions',
    'food_versions', 'barcode_products', 'food_favorites', 'food_recents',
    'food_search_analytics'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
  end loop;
end;
$$;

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
