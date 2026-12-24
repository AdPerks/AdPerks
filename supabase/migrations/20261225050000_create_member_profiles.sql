-- Persist the member display name used by the account dashboard.
-- This migration is exercised only in the isolated GitHub Actions PostgreSQL database.
create table if not exists public.member_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null
    check (char_length(btrim(display_name)) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.member_profiles enable row level security;

drop policy if exists "Members can read their own profile" on public.member_profiles;
create policy "Members can read their own profile"
  on public.member_profiles
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Members can create their own profile" on public.member_profiles;
create policy "Members can create their own profile"
  on public.member_profiles
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Members can update their own profile" on public.member_profiles;
create policy "Members can update their own profile"
  on public.member_profiles
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on public.member_profiles from public, anon;
grant select, insert, update on public.member_profiles to authenticated;
