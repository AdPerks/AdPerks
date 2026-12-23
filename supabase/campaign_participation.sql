-- AdPerks campaign participation (registration only; no ad views or rewards).
create table if not exists public.campaign_participants (
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  joined_at timestamptz not null default now(),
  primary key (campaign_id, user_id)
);

create index if not exists campaign_participants_user_joined_idx
  on public.campaign_participants (user_id, joined_at desc);

alter table public.campaign_participants enable row level security;

revoke all on public.campaign_participants from anon, authenticated;
grant select, insert on public.campaign_participants to authenticated;

drop policy if exists "Members can view own campaign participation"
  on public.campaign_participants;
create policy "Members can view own campaign participation"
  on public.campaign_participants
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Members can join currently active campaigns"
  on public.campaign_participants;
create policy "Members can join currently active campaigns"
  on public.campaign_participants
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1
      from public.campaigns c
      where c.id = campaign_id
        and c.status = 'active'
        and (c.starts_at is null or c.starts_at <= now())
        and (c.ends_at is null or c.ends_at > now())
    )
  );

notify pgrst, 'reload schema';
