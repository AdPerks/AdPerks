-- Disposable PostgreSQL fixture for reward-ledger migration integration tests.
-- This database is created per GitHub Actions job and is never a Supabase project.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end
$$;

-- Minimal Supabase Auth schema surface used by application migrations and
-- policy/trigger functions. No credentials or production identities are loaded.
create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function auth.uid()
returns uuid
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), '')::uuid,
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
  )
$$;

create or replace function auth.role()
returns text
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    nullif(current_setting('role', true), '')
  )
$$;

create or replace function auth.jwt()
returns jsonb
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  )
$$;

revoke all on schema auth from public;
revoke all on auth.users from public, anon, authenticated, service_role;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;
grant execute on function auth.jwt() to anon, authenticated, service_role;

create table public.campaigns (
  id uuid primary key,
  member_pool numeric(14,2) not null,
  reward_per_view numeric(14,2) not null default 1,
  currency char(3) not null default 'PHP',
  status text not null default 'active',
  sponsor_budget numeric(14,2) not null default 0,
  starts_at timestamptz,
  ends_at timestamptz
);

create table public.campaign_views (
  id uuid primary key,
  campaign_id uuid not null references public.campaigns(id),
  user_id uuid not null,
  status text not null default 'pending',
  provider_event_id text,
  provider_name text,
  verification_source text,
  verification_reference text,
  verified_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);

create table public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  campaign_id uuid not null references public.campaigns(id),
  view_id uuid,
  entry_type text not null,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'PHP',
  status text not null default 'pending',
  created_at timestamptz not null default now()
);
