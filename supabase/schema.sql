-- AdPerks foundation schema
-- Safe to run once in the Supabase SQL Editor. This creates the data model only;
-- no campaigns, views, rewards, or payouts are activated by this migration.

create table if not exists public.member_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'AdPerks Member',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  status text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'completed', 'cancelled')),
  currency char(3) not null default 'PHP',
  sponsor_budget numeric(14,2) not null default 0 check (sponsor_budget >= 0),
  member_pool numeric(14,2) not null default 0 check (member_pool >= 0),
  platform_pool numeric(14,2) not null default 0 check (platform_pool >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (member_pool + platform_pool <= sponsor_budget)
);

create table if not exists public.campaign_views (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  provider_event_id text unique,
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'rejected')),
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists campaign_views_user_created_idx
  on public.campaign_views(user_id, created_at desc);
create index if not exists campaign_views_campaign_status_idx
  on public.campaign_views(campaign_id, status);

create table if not exists public.reward_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  view_id uuid unique references public.campaign_views(id) on delete restrict,
  entry_type text not null check (entry_type in ('credit', 'debit', 'reversal')),
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'PHP',
  status text not null default 'pending'
    check (status in ('pending', 'available', 'paid', 'reversed')),
  created_at timestamptz not null default now()
);

create index if not exists reward_ledger_user_created_idx
  on public.reward_ledger(user_id, created_at desc);

-- Keep a member profile in sync when a new Supabase Auth user is created.
create or replace function public.create_adperks_member_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.member_profiles (user_id, display_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'AdPerks Member')
  )
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_adperks_auth_user_created on auth.users;
create trigger on_adperks_auth_user_created
  after insert on auth.users
  for each row execute function public.create_adperks_member_profile();

-- Backfill profiles for accounts that already exist.
insert into public.member_profiles (user_id, display_name)
select
  id,
  coalesce(nullif(trim(raw_user_meta_data ->> 'display_name'), ''), 'AdPerks Member')
from auth.users
on conflict (user_id) do nothing;

-- Enable row-level security on every user-facing table.
alter table public.member_profiles enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_views enable row level security;
alter table public.reward_ledger enable row level security;

-- Members can read and update only their own profile.
drop policy if exists "Members can read own profile" on public.member_profiles;
create policy "Members can read own profile"
  on public.member_profiles for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Members can update own profile" on public.member_profiles;
create policy "Members can update own profile"
  on public.member_profiles for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Signed-in members can see active campaigns only.
drop policy if exists "Members can read active campaigns" on public.campaigns;
create policy "Members can read active campaigns"
  on public.campaigns for select to authenticated
  using (status = 'active');

-- Members can read their own view and reward records.
-- No client-side insert/update/delete policies are created for these ledgers.
drop policy if exists "Members can read own campaign views" on public.campaign_views;
create policy "Members can read own campaign views"
  on public.campaign_views for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Members can read own reward ledger" on public.reward_ledger;
create policy "Members can read own reward ledger"
  on public.reward_ledger for select to authenticated
  using (auth.uid() = user_id);

-- Restrict table privileges; service-role backend operations bypass RLS.
revoke all on public.member_profiles, public.campaigns,
  public.campaign_views, public.reward_ledger from anon;
grant select on public.member_profiles, public.campaigns,
  public.campaign_views, public.reward_ledger to authenticated;
grant update (display_name) on public.member_profiles to authenticated;

-- Do not expose internal profile-trigger function to API roles.
revoke all on function public.create_adperks_member_profile() from public, anon, authenticated;
