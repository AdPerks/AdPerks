-- Server-side provider event registry, placement mapping, and durable candidate inbox.
-- All providers and placements remain disabled until policy approval and explicit configuration.
begin;

alter table public.campaign_views
  add column if not exists provider_event_type text,
  add column if not exists provider_placement_ref text,
  add column if not exists provider_occurred_at timestamptz;

create table if not exists private.provider_ingestion_providers (
  provider_name text primary key
    check (length(btrim(provider_name)) between 2 and 64),
  enabled boolean not null default false,
  incentivized_traffic_approved boolean not null default false,
  policy_approved_at timestamptz,
  policy_approved_by uuid references auth.users(id),
  allowed_event_types text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint provider_policy_approval_consistent check (
    (incentivized_traffic_approved and policy_approved_at is not null and policy_approved_by is not null)
    or
    (not incentivized_traffic_approved and policy_approved_at is null and policy_approved_by is null)
  ),
  constraint provider_enabled_requires_approval check (
    not enabled or (
      incentivized_traffic_approved
      and cardinality(allowed_event_types) > 0
    )
  ),
  constraint provider_event_types_bounded check (
    cardinality(allowed_event_types) <= 32
    and array_position(allowed_event_types, null) is null
  )
);

create table if not exists private.provider_placements (
  provider_name text not null
    references private.provider_ingestion_providers(provider_name) on delete restrict,
  placement_ref text not null
    check (length(btrim(placement_ref)) between 1 and 512),
  campaign_id uuid not null references public.campaigns(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (provider_name, placement_ref)
);

create index if not exists provider_placements_campaign_user_idx
  on private.provider_placements (campaign_id, user_id);

revoke all on private.provider_ingestion_providers from public, anon, authenticated, service_role;
revoke all on private.provider_placements from public, anon, authenticated, service_role;

comment on table private.provider_ingestion_providers is
  'Server-only provider registry. Every provider is disabled until policy approval and explicit operator configuration.';
comment on table private.provider_placements is
  'Server-only mapping from authenticated provider placement references to campaign and member identities.';

create or replace function public.resolve_provider_event_placement(
  p_provider_name text,
  p_placement_ref text,
  p_event_type text
)
returns table (
  campaign_id uuid,
  campaign_status text,
  funded boolean,
  provider_eligible boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the server-side provider ingestion role may resolve provider placements';
  end if;

  return query
    select
      c.id,
      c.status,
      (c.sponsor_budget > 0 and c.member_pool > 0 and c.reward_per_view > 0),
      (
        p.enabled
        and p.incentivized_traffic_approved
        and p_event_type = any(p.allowed_event_types)
        and pp.enabled
        and c.status = 'active'
        and c.sponsor_budget > 0
        and c.member_pool > 0
        and c.reward_per_view > 0
        and (c.starts_at is null or c.starts_at <= now())
        and (c.ends_at is null or c.ends_at > now())
      )
    from private.provider_ingestion_providers as p
    join private.provider_placements as pp on pp.provider_name = p.provider_name
    join public.campaigns as c on c.id = pp.campaign_id
    where p.provider_name = p_provider_name
      and pp.placement_ref = p_placement_ref;
end;
$function$;

revoke all on function public.resolve_provider_event_placement(text, text, text)
  from public, anon, authenticated;
grant execute on function public.resolve_provider_event_placement(text, text, text)
  to service_role;

comment on function public.resolve_provider_event_placement(text, text, text) is
  'Resolves a provider placement using server-only policy, placement, and campaign configuration.';

create or replace function public.persist_provider_event_candidate(
  p_provider_name text,
  p_provider_event_id text,
  p_placement_ref text,
  p_event_type text,
  p_occurred_at timestamptz,
  p_verification_reference text
)
returns table (
  outcome text,
  campaign_view_id uuid,
  campaign_id uuid,
  user_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_campaign_id uuid;
  v_user_id uuid;
  v_view_id uuid;
  v_existing public.campaign_views%rowtype;
  v_provider_enabled boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Only the server-side provider ingestion role may persist provider events';
  end if;

  if p_provider_name is null or length(btrim(p_provider_name)) not between 2 and 64
    or p_provider_event_id is null or length(btrim(p_provider_event_id)) not between 1 and 256
    or p_placement_ref is null or length(btrim(p_placement_ref)) not between 1 and 512
    or p_event_type is null or length(btrim(p_event_type)) not between 1 and 64
    or p_occurred_at is null
    or p_verification_reference is distinct from p_provider_event_id then
    raise exception 'Provider event candidate contains invalid normalized fields';
  end if;

  if p_occurred_at < now() - interval '5 minutes'
    or p_occurred_at > now() + interval '1 minute' then
    return query select 'stale_or_future_event'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select p.enabled and p.incentivized_traffic_approved
    and p_event_type = any(p.allowed_event_types)
    into v_provider_enabled
    from private.provider_ingestion_providers as p
    where p.provider_name = p_provider_name
    for share;

  if coalesce(v_provider_enabled, false) is not true then
    return query select 'provider_disabled'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  select c.id, pp.user_id
    into v_campaign_id, v_user_id
    from private.provider_placements as pp
    join public.campaigns as c on c.id = pp.campaign_id
    where pp.provider_name = p_provider_name
      and pp.placement_ref = p_placement_ref
      and pp.enabled = true
      and c.status = 'active'
      and c.sponsor_budget > 0
      and c.member_pool > 0
      and c.reward_per_view > 0
      and (c.starts_at is null or c.starts_at <= now())
      and (c.ends_at is null or c.ends_at > now())
    for share of pp, c;

  if not found then
    return query select 'event_not_eligible'::text, null::uuid, null::uuid, null::uuid;
    return;
  end if;

  insert into public.campaign_views (
    id, campaign_id, user_id, provider_event_id, provider_name, status,
    verification_source, verification_reference, provider_event_type,
    provider_placement_ref, provider_occurred_at, created_at
  ) values (
    gen_random_uuid(), v_campaign_id, v_user_id, p_provider_event_id,
    p_provider_name, 'pending', 'server_provider_signature',
    p_verification_reference, p_event_type, p_placement_ref, p_occurred_at, now()
  )
  on conflict (provider_name, provider_event_id)
    where provider_name is not null and provider_event_id is not null
  do nothing
  returning id into v_view_id;

  if v_view_id is not null then
    return query select 'persisted'::text, v_view_id, v_campaign_id, v_user_id;
    return;
  end if;

  select cv.*
    into v_existing
    from public.campaign_views as cv
    where cv.provider_name = p_provider_name
      and cv.provider_event_id = p_provider_event_id
    for share;

  if found
    and v_existing.campaign_id = v_campaign_id
    and v_existing.user_id = v_user_id
    and v_existing.provider_placement_ref = p_placement_ref
    and v_existing.provider_event_type = p_event_type
    and v_existing.provider_occurred_at = p_occurred_at
    and v_existing.verification_reference = p_verification_reference then
    return query select 'duplicate'::text, v_existing.id, v_existing.campaign_id, v_existing.user_id;
    return;
  end if;

  return query select 'idempotency_conflict'::text, null::uuid, null::uuid, null::uuid;
end;
$function$;

revoke all on function public.persist_provider_event_candidate(text, text, text, text, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.persist_provider_event_candidate(text, text, text, text, timestamptz, text)
  to service_role;

comment on function public.persist_provider_event_candidate(text, text, text, text, timestamptz, text) is
  'Persists authenticated provider evidence only after server-side provider approval, placement mapping, and campaign eligibility checks. Never creates a reward.';

commit;
