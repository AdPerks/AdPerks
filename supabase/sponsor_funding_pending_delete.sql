-- Allow administrators to permanently remove ONLY pending sponsor-funding entries.
-- Confirmed funding records remain protected and cannot be deleted by this policy.
grant delete on table public.sponsor_funding to authenticated;

drop policy if exists "Admins can delete pending sponsor funding" on public.sponsor_funding;
create policy "Admins can delete pending sponsor funding"
on public.sponsor_funding
for delete
to authenticated
using (
  (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  and status = 'pending'
);
