-- Admin configuration and immutable audit tests; disposable PostgreSQL only.
insert into auth.users (id, email) values
  ('30000000-0000-4000-8000-000000000103', 'provider-test-admin@example.invalid'),
  ('30000000-0000-4000-8000-000000000101', 'provider-test-member-a@example.invalid')
on conflict (id) do nothing;

insert into public.campaigns (
  id, member_pool, reward_per_view, currency, status, sponsor_budget, starts_at, ends_at
) values (
  '20000000-0000-4000-8000-000000000103', 100.00, 1.00, 'PHP', 'paused',
  250.00, now() - interval '1 day', now() + interval '1 day'
) on conflict (id) do nothing;

-- Authenticated non-admins cannot mutate provider policy.
select set_config(
  'request.jwt.claims',
  '{"sub":"30000000-0000-4000-8000-000000000103","app_metadata":{"role":"member"}}',
  false
);
select set_config('request.jwt.claim.role', 'authenticated', false);
do $non_admin$
declare
  v_failed boolean := false;
begin
  begin
    perform public.admin_configure_provider_ingestion(
      'audit-fixture-provider', true, array['impression'], 'non-admin must not approve'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Non-admin was allowed to configure provider policy';
  end if;
end
$non_admin$;

-- A verified admin can record policy approval, but cannot enable ingestion.
select set_config(
  'request.jwt.claims',
  '{"sub":"30000000-0000-4000-8000-000000000103","app_metadata":{"role":"admin"}}',
  false
);
select public.admin_configure_provider_ingestion(
  'audit-fixture-provider', true, array['IMPRESSION'], 'Documented policy review approved'
);
select public.admin_configure_provider_placement(
  'audit-fixture-provider', 'audit-placement-1',
  '20000000-0000-4000-8000-000000000103',
  '30000000-0000-4000-8000-000000000101',
  'Mapped placement for controlled testing'
);

do $admin_audit$
declare
  v_count integer;
begin
  if not exists (
    select 1 from private.provider_ingestion_providers
    where provider_name = 'audit-fixture-provider'
      and incentivized_traffic_approved
      and policy_approved_by = '30000000-0000-4000-8000-000000000103'
      and allowed_event_types = array['impression']::text[]
      and enabled = false
  ) then
    raise exception 'Admin policy configuration failed or enabled provider unexpectedly';
  end if;
  if not exists (
    select 1 from private.provider_placements
    where provider_name = 'audit-fixture-provider'
      and placement_ref = 'audit-placement-1'
      and campaign_id = '20000000-0000-4000-8000-000000000103'
      and enabled = false
  ) then
    raise exception 'Admin placement mapping failed or enabled placement unexpectedly';
  end if;
  select count(*) into v_count
    from private.provider_ingestion_audit
    where provider_name = 'audit-fixture-provider'
      and actor_user_id = '30000000-0000-4000-8000-000000000103';
  if v_count <> 2 then
    raise exception 'Expected two audited admin changes, found %', v_count;
  end if;
  if exists (
    select 1 from private.provider_ingestion_audit
    where provider_name = 'audit-fixture-provider'
      and (before_state is not null or after_state ->> 'enabled' <> 'false')
  ) then
    raise exception 'Audit record did not preserve safe before/after disabled state';
  end if;
end
$admin_audit$;

-- Policy revocation is also audited and cannot enable the provider.
select public.admin_configure_provider_ingestion(
  'audit-fixture-provider', false, '{}'::text[], 'Policy approval withdrawn pending review'
);

do $revoke_audit$
declare
  v_count integer;
begin
  if exists (
    select 1 from private.provider_ingestion_providers
    where provider_name = 'audit-fixture-provider'
      and (enabled or incentivized_traffic_approved or cardinality(allowed_event_types) <> 0)
  ) then
    raise exception 'Policy revocation did not fail closed';
  end if;
  select count(*) into v_count
    from private.provider_ingestion_audit
    where provider_name = 'audit-fixture-provider';
  if v_count <> 3 then
    raise exception 'Policy revocation was not appended to the audit log';
  end if;
end
$revoke_audit$;

-- Audit history cannot be edited or deleted, even by the table owner through trigger paths.
do $immutable_audit$
declare
  v_failed boolean := false;
begin
  begin
    update private.provider_ingestion_audit
      set reason = 'tampered audit reason'
      where provider_name = 'audit-fixture-provider';
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Provider configuration audit rows were mutable';
  end if;
  v_failed := false;
  begin
    truncate table private.provider_ingestion_audit;
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Provider configuration audit history could be truncated';
  end if;
end
$immutable_audit$;

do $audit_pass$
begin
  raise notice 'PASS: non-admin configuration denied; admin policy and placement changes audited; provider and placement remain disabled; revocation is audited; audit rows are immutable';
end
$audit_pass$;
