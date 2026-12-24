-- Restrict sponsor profile reads to the verified owner and authorized administrators.
-- Sponsor ownership is created only through the SECURITY DEFINER claim RPC.
alter table public.sponsors enable row level security;

do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'sponsors'
  loop
    execute format('drop policy %I on public.sponsors', existing_policy.policyname);
  end loop;
end;
$$;

revoke all on table public.sponsors from public, anon, authenticated;
grant select on table public.sponsors to authenticated;

create policy "Owners and admins can read sponsor profiles"
on public.sponsors
for select
to authenticated
using (
  owner_id = (select auth.uid())
  or ((select auth.jwt()) -> 'app_metadata' ->> 'role') = 'admin'
);

comment on table public.sponsors is
  'Sponsor profiles are readable only by their verified owner or an authorized AdPerks administrator. Ownership is assigned through the approved-application claim RPC.';
