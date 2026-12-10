-- =============================================================================
-- CALOTRIX — mobile production migration (REVIEW BEFORE APPLYING)
--   1. Security hardening flagged by Supabase advisors
--   2. device_tokens table for FCM / APNs push notifications
-- Safe to re-run (idempotent).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1a. Trigger / event-trigger functions should never be callable through the
--     REST RPC endpoint. Triggers keep working after EXECUTE is revoked because
--     Postgres only checks EXECUTE on the trigger function at CREATE TRIGGER time.
-- -----------------------------------------------------------------------------
revoke execute on function public.protect_user_privileged_fields() from public, anon, authenticated;

do $$
begin
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
  ) then
    execute 'revoke execute on function public.rls_auto_enable() from public, anon, authenticated';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 1b. Pin search_path on set_updated_at (advisor: function_search_path_mutable)
-- -----------------------------------------------------------------------------
alter function public.set_updated_at() set search_path = public, pg_temp;

-- -----------------------------------------------------------------------------
-- 1c. RLS helper functions: is_admin(), is_active_trainer_of(text),
--     client_shares_scope(text, text)
--
--     These are referenced by RLS policies on ~20 tables that apply to the
--     `public` role (anon + authenticated). Postgres evaluates policy functions
--     with the caller's privileges, so revoking EXECUTE from anon/authenticated
--     would break reads such as the anon `app_config` fetch at app start.
--
--     They only return booleans derived from auth.uid() (false for anon), so the
--     exposure is "can I see whether *I* am an admin / trainer of X". We keep
--     EXECUTE (accepted advisor warning). If you later want them off the
--     RPC surface, move them to a non-exposed schema (e.g. `private`) and update
--     the policies in the same migration.
-- -----------------------------------------------------------------------------
--     (Already pinned to search_path=public in production; no change needed.)

-- -----------------------------------------------------------------------------
-- 2. Push notification device tokens
--    Written ONLY by the API server (service role) via /api/devices/register.
--    RLS is enabled with no client policies, so anon/authenticated cannot read
--    or write tokens directly.
-- -----------------------------------------------------------------------------
create table if not exists public.device_tokens (
  id text primary key,                      -- sha256(token) prefix, stable per device token
  user_id text not null references public.users(uid) on delete cascade,
  token text not null unique,
  platform text not null check (platform in ('ios', 'android', 'web')),
  app_version text,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_device_tokens_user on public.device_tokens (user_id);

alter table public.device_tokens enable row level security;
revoke all on public.device_tokens from anon, authenticated;

drop trigger if exists trg_device_tokens_updated_at on public.device_tokens;
create trigger trg_device_tokens_updated_at
  before update on public.device_tokens
  for each row execute function public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. Dashboard-only setting (cannot be done in SQL):
--    Authentication -> Providers -> Email -> enable "Leaked password protection"
-- -----------------------------------------------------------------------------
