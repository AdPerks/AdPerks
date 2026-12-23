-- AdPerks admin campaign management
-- Allows only accounts with app_metadata.role = 'admin' to manage campaigns.
-- Members continue to see active campaigns only. No view verification or rewards are enabled.

grant select, insert, update on table public.campaigns to authenticated;

drop policy if exists "Admins can view all campaigns" on public.campaigns;
create policy "Admins can view all campaigns"
  on public.campaigns
  for select
  to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can create campaigns" on public.campaigns;
create policy "Admins can create campaigns"
  on public.campaigns
  for insert
  to authenticated
  with check (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    and status in ('draft', 'active', 'paused', 'completed', 'cancelled')
  );

drop policy if exists "Admins can update campaigns" on public.campaigns;
create policy "Admins can update campaigns"
  on public.campaigns
  for update
  to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check (
    (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
    and status in ('draft', 'active', 'paused', 'completed', 'cancelled')
  );
