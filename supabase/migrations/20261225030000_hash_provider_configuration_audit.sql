-- Tamper-evident provider configuration history and serialized admin changes.
-- This is a development-branch migration; it is not applied to production.
begin;

alter table private.provider_ingestion_audit
  add column if not exists previous_hash text,
  add column if not exists entry_hash text;

create or replace function private.provider_ingestion_audit_hash(
  p_id bigint,
  p_actor_user_id uuid,
  p_provider_name text,
  p_placement_ref text,
  p_action text,
  p_reason text,
  p_before_state jsonb,
  p_after_state jsonb,
  p_created_at timestamptz,
  p_previous_hash text
)
returns text
language sql
immutable
set search_path = ''
as $function$
  select pg_catalog.encode(
    pg_catalog.sha256(
      pg_catalog.convert_to(
        pg_catalog.jsonb_build_object(
          'id', p_id,
          'actor_user_id', p_actor_user_id,
          'provider_name', p_provider_name,
          'placement_ref', p_placement_ref,
          'action', p_action,
          'reason', p_reason,
          'before_state', p_before_state,
          'after_state', p_after_state,
          'created_at_epoch', extract(epoch from p_created_at),
          'previous_hash', p_previous_hash
        )::text,
        'UTF8'
      )
    ),
    'hex'
  );
$function$;

revoke all on function private.provider_ingestion_audit_hash(
  bigint, uuid, text, text, text, text, jsonb, jsonb, timestamptz, text
) from public, anon, authenticated, service_role;

create or replace function private.chain_provider_ingestion_audit_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_previous_hash text;
begin
  -- Serialize entries per provider so concurrent administrators cannot fork the chain.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('provider-audit:' || new.provider_name, 0)
  );

  select a.entry_hash
    into v_previous_hash
    from private.provider_ingestion_audit as a
    where a.provider_name = new.provider_name
      and a.id <> new.id
    order by a.id desc
    limit 1;

  new.previous_hash := coalesce(v_previous_hash, repeat('0', 64));
  new.entry_hash := private.provider_ingestion_audit_hash(
    new.id, new.actor_user_id, new.provider_name, new.placement_ref,
    new.action, new.reason, new.before_state, new.after_state,
    new.created_at, new.previous_hash
  );
  return new;
end;
$function$;

revoke all on function private.chain_provider_ingestion_audit_insert()
  from public, anon, authenticated, service_role;

drop trigger if exists provider_ingestion_audit_chain_insert
  on private.provider_ingestion_audit;
create trigger provider_ingestion_audit_chain_insert
before insert on private.provider_ingestion_audit
for each row execute function private.chain_provider_ingestion_audit_insert();

-- Backfill existing development audit entries in immutable identity order.
alter table private.provider_ingestion_audit
  disable trigger provider_ingestion_audit_immutable;
alter table private.provider_ingestion_audit
  disable trigger provider_ingestion_audit_no_truncate;
alter table private.provider_ingestion_audit
  disable trigger provider_ingestion_audit_chain_insert;

with recursive ordered_audit as (
  select a.*,
    row_number() over (partition by a.provider_name order by a.id) as position
  from private.provider_ingestion_audit a
),
chain as (
  select
    o.id, o.provider_name, repeat('0', 64)::text as previous_hash,
    private.provider_ingestion_audit_hash(
      o.id, o.actor_user_id, o.provider_name, o.placement_ref, o.action,
      o.reason, o.before_state, o.after_state, o.created_at, repeat('0', 64)
    ) as entry_hash,
    o.position
  from ordered_audit o
  where o.position = 1
  union all
  select
    o.id, o.provider_name, c.entry_hash,
    private.provider_ingestion_audit_hash(
      o.id, o.actor_user_id, o.provider_name, o.placement_ref, o.action,
      o.reason, o.before_state, o.after_state, o.created_at, c.entry_hash
    ),
    o.position
  from chain c
  join ordered_audit o
    on o.provider_name = c.provider_name
   and o.position = c.position + 1
)
update private.provider_ingestion_audit a
set previous_hash = c.previous_hash,
    entry_hash = c.entry_hash
from chain c
where c.id = a.id;

alter table private.provider_ingestion_audit
  enable trigger provider_ingestion_audit_immutable;
alter table private.provider_ingestion_audit
  enable trigger provider_ingestion_audit_no_truncate;
alter table private.provider_ingestion_audit
  enable trigger provider_ingestion_audit_chain_insert;

alter table private.provider_ingestion_audit
  alter column previous_hash set not null,
  alter column previous_hash set default repeat('0', 64),
  alter column entry_hash set not null;

alter table private.provider_ingestion_audit
  drop constraint if exists provider_ingestion_audit_hash_format;
alter table private.provider_ingestion_audit
  add constraint provider_ingestion_audit_hash_format
  check (
    previous_hash ~ '^[0-9a-f]{64}$'
    and entry_hash ~ '^[0-9a-f]{64}$'
  );

create or replace function private.verify_provider_ingestion_audit()
returns table (provider_name text, issue text)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin'
    or auth.uid() is null then
    raise exception 'Only an authorized AdPerks administrator can verify provider configuration history';
  end if;

  return query
  with ordered as (
    select a.*,
      lag(a.entry_hash) over (
        partition by a.provider_name order by a.id
      ) as prior_hash,
      row_number() over (
        partition by a.provider_name order by a.id
      ) as position
    from private.provider_ingestion_audit a
  )
  select o.provider_name, 'broken_hash_chain'::text
  from ordered o
  where o.previous_hash is distinct from coalesce(o.prior_hash, repeat('0', 64))
  union all
  select o.provider_name, 'invalid_entry_hash'::text
  from ordered o
  where o.entry_hash is distinct from private.provider_ingestion_audit_hash(
    o.id, o.actor_user_id, o.provider_name, o.placement_ref, o.action,
    o.reason, o.before_state, o.after_state, o.created_at, o.previous_hash
  );
end;
$function$;

revoke all on function private.verify_provider_ingestion_audit() from public, anon;
grant execute on function private.verify_provider_ingestion_audit() to authenticated;

-- Serialize administrator configuration operations before reading before_state.
-- This makes each audit snapshot correspond to the immediately preceding config state.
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
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' or v_actor is null then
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

  v_types := coalesce((
    select array_agg(x order by x)
    from (
      select distinct lower(btrim(e)) as x
      from unnest(coalesce(p_allowed_event_types, '{}'::text[])) as e
    ) normalized
    where x is not null and length(x) between 1 and 64
  ), '{}'::text[]);

  if cardinality(v_types) <> cardinality(coalesce(p_allowed_event_types, '{}'::text[]))
    or cardinality(v_types) > 32
    or (p_policy_approved and cardinality(v_types) = 0)
    or (not p_policy_approved and cardinality(v_types) <> 0) then
    raise exception 'Approved providers require 1 to 32 valid event types; revoked providers require an empty allowlist';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('provider-config:' || btrim(p_provider_name), 0)
  );

  select jsonb_build_object(
    'enabled', p.enabled,
    'incentivized_traffic_approved', p.incentivized_traffic_approved,
    'policy_approved_at', p.policy_approved_at,
    'policy_approved_by', p.policy_approved_by,
    'allowed_event_types', p.allowed_event_types
  ) into v_before
  from private.provider_ingestion_providers p
  where p.provider_name = btrim(p_provider_name)
  for update;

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
  from private.provider_ingestion_providers p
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
  if (auth.jwt() -> 'app_metadata' ->> 'role') is distinct from 'admin' or v_actor is null then
    raise exception 'Only an authorized AdPerks administrator may configure provider placements';
  end if;
  if p_provider_name is null or length(btrim(p_provider_name)) not between 2 and 64 then
    raise exception 'Provider name must contain 2 to 64 characters';
  end if;
  if p_reason is null or length(btrim(p_reason)) not between 10 and 500 then
    raise exception 'An audit reason of 10 to 500 characters is required';
  end if;
  if p_placement_ref is null or length(btrim(p_placement_ref)) not between 1 and 512 then
    raise exception 'Placement reference must contain 1 to 512 characters';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('provider-config:' || btrim(p_provider_name), 0)
  );

  if not exists (
    select 1 from private.provider_ingestion_providers p
    where p.provider_name = btrim(p_provider_name)
    for update
  ) then
    raise exception 'Provider must be configured before its placements';
  end if;

  select jsonb_build_object(
    'campaign_id', pp.campaign_id, 'user_id', pp.user_id, 'enabled', pp.enabled
  ) into v_before
  from private.provider_placements pp
  where pp.provider_name = btrim(p_provider_name)
    and pp.placement_ref = btrim(p_placement_ref)
  for update;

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

commit;
