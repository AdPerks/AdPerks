-- AdPerks: private sponsor application administration
-- Run in Supabase SQL Editor after sponsor_applications.sql.
-- Admin access is based on auth.users.raw_app_meta_data, not user-editable user_metadata.
grant select on public.sponsor_applications to authenticated;
grant update (status) on public.sponsor_applications to authenticated;

drop policy if exists "Admins can view sponsor applications" on public.sponsor_applications;
create policy "Admins can view sponsor applications"
  on public.sponsor_applications
  for select
  to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can update sponsor application status" on public.sponsor_applications;
create policy "Admins can update sponsor application status"
  on public.sponsor_applications
  for update
  to authenticated
  using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
  with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');
