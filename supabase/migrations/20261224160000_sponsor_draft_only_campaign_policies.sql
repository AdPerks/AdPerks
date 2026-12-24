-- Sponsors may manage their own draft campaigns only.
-- Campaign activation and all non-draft status transitions remain admin-controlled.

drop policy if exists "Admins or sponsors can create campaigns" on public.campaigns;
create policy "Admins or sponsors can create draft campaigns"
on public.campaigns
for insert
to authenticated
with check (
  (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
    and status = any (array['draft','pending','active','paused','completed','cancelled'])
  )
  or (
    status = 'draft'
    and exists (
      select 1
      from public.sponsors as s
      where s.id = campaigns.sponsor_id
        and s.owner_id = (select auth.uid())
    )
  )
);

drop policy if exists "Admins or sponsors can update campaigns" on public.campaigns;
create policy "Admins or sponsors can update campaigns"
on public.campaigns
for update
to authenticated
using (
  ((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
  or (
    status = 'draft'
    and exists (
      select 1
      from public.sponsors as s
      where s.id = campaigns.sponsor_id
        and s.owner_id = (select auth.uid())
    )
  )
)
with check (
  (
    ((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
    and status = any (array['draft','pending','active','paused','completed','cancelled'])
  )
  or (
    status = 'draft'
    and exists (
      select 1
      from public.sponsors as s
      where s.id = campaigns.sponsor_id
        and s.owner_id = (select auth.uid())
    )
  )
);
