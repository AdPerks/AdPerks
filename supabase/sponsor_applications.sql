-- AdPerks sponsor application intake
-- Run this once in the Supabase SQL Editor.
create table if not exists public.sponsor_applications (
  id uuid primary key default gen_random_uuid(),
  business_name text not null check (char_length(btrim(business_name)) between 2 and 120),
  contact_name text not null check (char_length(btrim(contact_name)) between 2 and 100),
  email text not null check (char_length(btrim(email)) between 5 and 254),
  website text null check (website is null or char_length(website) <= 300),
  campaign_goal text not null check (char_length(btrim(campaign_goal)) between 2 and 160),
  campaign_description text not null check (char_length(btrim(campaign_description)) between 20 and 2000),
  proposed_budget numeric(12,2) null check (proposed_budget is null or proposed_budget >= 0),
  status text not null default 'pending' check (status in ('pending','under_review','approved','rejected')),
  created_at timestamptz not null default now()
);
alter table public.sponsor_applications enable row level security;
revoke all on public.sponsor_applications from anon, authenticated;
grant insert (business_name, contact_name, email, website, campaign_goal, campaign_description, proposed_budget)
  on public.sponsor_applications to anon, authenticated;
drop policy if exists "Anyone can submit a pending sponsor application" on public.sponsor_applications;
create policy "Anyone can submit a pending sponsor application"
  on public.sponsor_applications for insert to anon, authenticated
  with check (status = 'pending');
-- No SELECT, UPDATE, or DELETE policy is created: submissions stay private.
