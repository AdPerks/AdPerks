-- Audited, admin-only provider configuration. Provider and placement enablement is
-- intentionally unavailable in this migration: all writes force enabled=false.
begin;

create table if not exists private.provider_ingestion_audit (
  id bigint generated always as identity primary key,
  actor_user_id uuid not null references auth.users(id) on delete restrict,
  provider_name text not null,
  placement_ref text,
  action text not null check (action in ('provider_policy_configured','provider_policy_revoked','placement_configured')),
  reason text not null check (length(btrim(reason)) between 10 and 500),
  before_state jsonb,
  after_state jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists provider_ingestion_audit_provider_created_idx
  on private.provider_ingestion_audit (provider_name, created_at desc);

revoke all on private.provider_ingestion_audit from public, anon, authenticated, service_role;

create or replace function private.reject_provider_audit_mutation()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  raise exception 'Provider configuration audit records are append-only';
end;
$function$;

revoke all on function private.reject_provider_audit_mutation() from public, anon, authenticated, service_role;

drop trigger if exists provider_ingestion_audit_immutable on private.provider_ingestion_audit;
create trigger provider_ingestion_audit_immutable
before update or delete on private.provider_ingestion_audit
for each row execute function private.reject_provider_audit_mutation();

create trigger provider_ingestion_audit_no_truncate
before truncate on private.provider_ingestion_audit
for each statement execute function private.reject_provider_audit_mutation();

create or replace function private.admin_configure_provider_ingestion(
  p_provider_name text,
  p_policy_approved boolean,
  p_allowed_event_types text[],
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_before jsonb;
  v_after jsonb;
  v_types text[];
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin'
    or v_actor is null then
    raise exception 'Only an authorized AdPerks administrator may configure provider policy';
  end if;
  if p_provider_name is null or length(btrim(p_provider_name)) not between 2 and 64 then
    raise exception 'Provider name must contain 2 to 64 characters';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'An audit reason of 10 to 500 characters is required';
  end if;
  if p_policy_approved is null then
    raise exception 'Policy approval decision is required';
  end if;

  select coalesce(array_agg(distinct lower(btrim(x)) order by lower(btrim(x))), '{}'::text[])
    into v_types
    from unnest(coalesce(p_allowed_event_types, '{}'::text[])) as x
    where x is not null and length(btrim(x)) between 1 and 64;

  if cardinality(v_types) <> cardinality(coalesce(p_allowed_event_types, '{}'::text[]))
    or cardinality(v_types) > 32
    or (p_policy_approved and cardinality(v_types) = 0)
    or (not p_policy_approved and cardinality(v_types) <> 0) then
    raise exception 'Approved providers require 1 to 32 valid event types; revoked providers require an empty allowlist';
  end if;

  select jsonb_build_object(
    'enabled', p.enabled,
    'incentivized_traffic_approved', p.incentivized_traffic_approved,
    'policy_approved_at', p.policy_approved_at,
    'policy_approved_by', p.policy_approved_by,
    'allowed_event_types', p.allowed_event_types
  ) into v_before
  from private.provider_ingestion_providers as p
  where p.provider_name = btrim(p_provider_name);

  insert into private.provider_ingestion_providers (
    provider_name, enabled, incentivized_traffic_approved,
    policy_approved_at, policy_approved_by, allowed_event_types, updated_at
  ) values (
    btrim(p_provider_name), false, p_policy_approved,
    case when p_policy_approved then now() else null end,
    case when p_policy_approved then v_actor else null end,
    v_types, now()
  )
  on conflict (provider_name) do update set
    enabled = false,
    incentivized_traffic_approved = excluded.incentivized_traffic_approved,
    policy_approved_at = excluded.policy_approved_at,
    policy_approved_by = excluded.policy_approved_by,
    allowed_event_types = excluded.allowed_event_types,
    updated_at = now();

  select jsonb_build_object(
    'enabled', p.enabled,
    'incentivized_traffic_approved', p.incentivized_traffic_approved,
    'policy_approved_at', p.policy_approved_at,
    'policy_approved_by', p.policy_approved_by,
    'allowed_event_types', p.allowed_event_types
  ) into v_after
  from private.provider_ingestion_providers as p
  where p.provider_name = btrim(p_provider_name);

  insert into private.provider_ingestion_audit (
    actor_user_id, provider_name, action, reason, before_state, after_state
  ) values (
    v_actor, btrim(p_provider_name),
    case when p_policy_approved then 'provider_policy_configured' else 'provider_policy_revoked' end,
    btrim(p_reason), v_before, v_after
  );
end;
$function$;

create or replace function private.admin_configure_provider_placement(
  p_provider_name text,
  p_placement_ref text,
  p_campaign_id uuid,
  p_user_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_before jsonb;
  v_after jsonb;
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin'
    or v_actor is null then
    raise exception 'Only an authorized AdPerks administrator may configure provider placements';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'An audit reason of 10 to 500 characters is required';
  end if;
  if p_placement_ref is null or length(btrim(p_placement_ref)) not between 1 and 512 then
    raise exception 'Placement reference must contain 1 to 512 characters';
  end if;
  if not exists (
    select 1 from private.provider_ingestion_providers p
    where p.provider_name = btrim(p_provider_name)
  ) then
    raise exception 'Provider must be configured before its placements';
  end if;

  select jsonb_build_object(
    'campaign_id', pp.campaign_id, 'user_id', pp.user_id, 'enabled', pp.enabled
  ) into v_before
  from private.provider_placements pp
  where pp.provider_name = btrim(p_provider_name)
    and pp.placement_ref = btrim(p_placement_ref);

  insert into private.provider_placements (
    provider_name, placement_ref, campaign_id, user_id, enabled
  ) values (
    btrim(p_provider_name), btrim(p_placement_ref), p_campaign_id, p_user_id, false
  )
  on conflict (provider_name, placement_ref) do update set
    campaign_id = excluded.campaign_id,
    user_id = excluded.user_id,
    enabled = false;

  select jsonb_build_object(
    'campaign_id', pp.campaign_id, 'user_id', pp.user_id, 'enabled', pp.enabled
  ) into v_after
  from private.provider_placements pp
  where pp.provider_name = btrim(p_provider_name)
    and pp.placement_ref = btrim(p_placement_ref);

  insert into private.provider_ingestion_audit (
    actor_user_id, provider_name, placement_ref, action, reason, before_state, after_state
  ) values (
    v_actor, btrim(p_provider_name), btrim(p_placement_ref),
    'placement_configured', btrim(p_reason), v_before, v_after
  );
end;
$function$;

revoke all on function private.admin_configure_provider_ingestion(text, boolean, text[], text)
  from public, anon, authenticated, service_role;
revoke all on function private.admin_configure_provider_placement(text, text, uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.admin_configure_provider_ingestion(text, boolean, text[], text)
  to authenticated;
grant execute on function private.admin_configure_provider_placement(text, text, uuid, uuid, text)
  to authenticated;

create or replace function public.admin_configure_provider_ingestion(
  p_provider_name text,
  p_policy_approved boolean,
  p_allowed_event_types text[],
  p_reason text
)
returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.admin_configure_provider_ingestion(
    p_provider_name, p_policy_approved, p_allowed_event_types, p_reason
  );
$function$;

create or replace function public.admin_configure_provider_placement(
  p_provider_name text,
  p_placement_ref text,
  p_campaign_id uuid,
  p_user_id uuid,
  p_reason text
)
returns void
language sql
security invoker
set search_path = ''
as $function$
  select private.admin_configure_provider_placement(
    p_provider_name, p_placement_ref, p_campaign_id, p_user_id, p_reason
  );
$function$;

revoke all on function public.admin_configure_provider_ingestion(text, boolean, text[], text)
  from public, anon;
revoke all on function public.admin_configure_provider_placement(text, text, uuid, uuid, text)
  from public, anon;
grant execute on function public.admin_configure_provider_ingestion(text, boolean, text[], text)
  to authenticated;
grant execute on function public.admin_configure_provider_placement(text, text, uuid, uuid, text)
  to authenticated;

commit;
