-- Durable provider-event inbox tests. This file runs only in disposable CI PostgreSQL.
insert into auth.users (id, email) values
  ('30000000-0000-4000-8000-000000000101', 'provider-test-member-a@example.invalid'),
  ('30000000-0000-4000-8000-000000000102', 'provider-test-member-b@example.invalid')
on conflict (id) do nothing;

insert into public.campaigns (
  id, member_pool, reward_per_view, currency, status, sponsor_budget, starts_at, ends_at
) values
  ('20000000-0000-4000-8000-000000000101', 100.00, 1.00, 'PHP', 'active', 250.00, now() - interval '1 day', now() + interval '1 day'),
  ('20000000-0000-4000-8000-000000000102', 100.00, 1.00, 'PHP', 'active', 250.00, now() - interval '1 day', now() + interval '1 day'),
  ('20000000-0000-4000-8000-000000000103', 100.00, 1.00, 'PHP', 'active', 250.00, now() - interval '1 day', now() + interval '1 day')
on conflict (id) do nothing;

insert into private.provider_ingestion_providers (
  provider_name, enabled, incentivized_traffic_approved, allowed_event_types
) values
  ('fixture-provider-a', false, false, array['impression','completion']),
  ('fixture-provider-b', false, false, array['impression'])
on conflict (provider_name) do nothing;

insert into private.provider_placements (
  provider_name, placement_ref, campaign_id, user_id, enabled
) values
  ('fixture-provider-a', 'placement-member-a', '20000000-0000-4000-8000-000000000101', '30000000-0000-4000-8000-000000000101', false),
  ('fixture-provider-a', 'placement-member-b', '20000000-0000-4000-8000-000000000102', '30000000-0000-4000-8000-000000000102', false),
  ('fixture-provider-a', 'placement-member-draft', '20000000-0000-4000-8000-000000000103', '30000000-0000-4000-8000-000000000101', false),
  ('fixture-provider-b', 'placement-member-a', '20000000-0000-4000-8000-000000000101', '30000000-0000-4000-8000-000000000101', false)
on conflict (provider_name, placement_ref) do nothing;

-- Even the service role cannot ingest while the provider has not been approved/enabled.
select set_config('request.jwt.claim.role', 'service_role', false);
do $provider_disabled$
declare
  v_outcome text;
begin
  select outcome into v_outcome
    from public.persist_provider_event_candidate(
      'fixture-provider-a', 'provider-event-disabled', 'placement-member-a',
      'impression', now(), 'provider-event-disabled'
    );
  if v_outcome <> 'provider_disabled' then
    raise exception 'Expected disabled provider to fail closed, got %', v_outcome;
  end if;
  if exists (select 1 from public.campaign_views where provider_event_id = 'provider-event-disabled') then
    raise exception 'Disabled provider created a campaign view';
  end if;
end
$provider_disabled$;

-- Approval and activation are explicit test-only fixture operations.
update private.provider_ingestion_providers
  set incentivized_traffic_approved = true,
      policy_approved_at = now(),
      policy_approved_by = '30000000-0000-4000-8000-000000000101',
      enabled = true
  where provider_name in ('fixture-provider-a', 'fixture-provider-b');

update private.provider_placements
  set enabled = true
  where provider_name in ('fixture-provider-a', 'fixture-provider-b');

do $provider_persistence$
declare
  v_outcome text;
  v_view_id uuid;
  v_campaign_id uuid;
  v_user_id uuid;
  v_duplicate_id uuid;
begin
  select outcome, campaign_view_id, campaign_id, user_id
    into v_outcome, v_view_id, v_campaign_id, v_user_id
    from public.persist_provider_event_candidate(
      'fixture-provider-a', 'provider-event-001', 'placement-member-a',
      'impression', now(), 'provider-event-001'
    );
  if v_outcome <> 'persisted' or v_view_id is null
    or v_campaign_id <> '20000000-0000-4000-8000-000000000101'
    or v_user_id <> '30000000-0000-4000-8000-000000000101' then
    raise exception 'Expected server-mapped pending event; outcome %, view %, campaign %, user %',
      v_outcome, v_view_id, v_campaign_id, v_user_id;
  end if;

  if not exists (
    select 1 from public.campaign_views
    where id = v_view_id
      and status = 'pending'
      and provider_name = 'fixture-provider-a'
      and provider_event_id = 'provider-event-001'
      and verification_source = 'server_provider_signature'
      and provider_placement_ref = 'placement-member-a'
      and provider_event_type = 'impression'
  ) then
    raise exception 'Normalized provider evidence was not persisted as pending review';
  end if;

  -- Exact delivery retry is idempotent and returns the original view.
  select outcome, campaign_view_id into v_outcome, v_duplicate_id
    from public.persist_provider_event_candidate(
      'fixture-provider-a', 'provider-event-001', 'placement-member-a',
      'impression', (select provider_occurred_at from public.campaign_views where id = v_view_id),
      'provider-event-001'
    );
  if v_outcome <> 'duplicate' or v_duplicate_id <> v_view_id then
    raise exception 'Exact provider retry was not acknowledged idempotently';
  end if;

  -- Same provider event ID with a different mapped member/payload is a conflict.
  select outcome into v_outcome
    from public.persist_provider_event_candidate(
      'fixture-provider-a', 'provider-event-001', 'placement-member-b',
      'completion', now(), 'provider-event-001'
    );
  if v_outcome <> 'idempotency_conflict' then
    raise exception 'Changed provider event payload was not rejected as an idempotency conflict: %', v_outcome;
  end if;

  -- Same event ID from another provider is a distinct namespaced event.
  select outcome into v_outcome
    from public.persist_provider_event_candidate(
      'fixture-provider-b', 'provider-event-001', 'placement-member-a',
      'impression', now(), 'provider-event-001'
    );
  if v_outcome <> 'persisted' then
    raise exception 'Provider-scoped event ID was incorrectly treated as a duplicate: %', v_outcome;
  end if;

  -- The server-side placement map is authoritative; disabled placements fail closed.
  update private.provider_placements set enabled = false
    where provider_name = 'fixture-provider-a' and placement_ref = 'placement-member-b';
  select outcome into v_outcome
    from public.persist_provider_event_candidate(
      'fixture-provider-a', 'provider-event-disabled-placement', 'placement-member-b',
      'impression', now(), 'provider-event-disabled-placement'
    );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Disabled placement was not rejected: %', v_outcome;
  end if;


-- Campaign lifecycle changes are re-evaluated for every incoming event.
-- Use independent campaign fixtures: paused/completed states are intentionally irreversible.
do $campaign_lifecycle$
declare
  v_outcome text;
begin
  update private.provider_placements set enabled = true
    where provider_name = 'fixture-provider-a' and placement_ref = 'placement-member-b';
  update public.campaigns set status = 'paused'
    where id = '20000000-0000-4000-8000-000000000102';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-paused-campaign', 'placement-member-b',
    'impression', now(), 'provider-paused-campaign'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Paused campaign accepted a provider event: %', v_outcome;
  end if;

  update private.provider_placements set enabled = true
    where provider_name = 'fixture-provider-a' and placement_ref = 'placement-member-draft';
  update public.campaigns set status = 'draft'
    where id = '20000000-0000-4000-8000-000000000103';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-draft-campaign', 'placement-member-draft',
    'impression', now(), 'provider-draft-campaign'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Draft campaign accepted a provider event: %', v_outcome;
  end if;

  update public.campaigns set sponsor_budget = 0
    where id = '20000000-0000-4000-8000-000000000101';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-depleted-budget', 'placement-member-a',
    'impression', now(), 'provider-depleted-budget'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Unfunded campaign accepted a provider event: %', v_outcome;
  end if;

  update public.campaigns set sponsor_budget = 250, member_pool = 0
    where id = '20000000-0000-4000-8000-000000000101';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-empty-member-pool', 'placement-member-a',
    'impression', now(), 'provider-empty-member-pool'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Campaign with empty member pool accepted a provider event: %', v_outcome;
  end if;

  update public.campaigns set member_pool = 100, reward_per_view = 0
    where id = '20000000-0000-4000-8000-000000000101';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-zero-reward', 'placement-member-a',
    'impression', now(), 'provider-zero-reward'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Campaign with zero reward rate accepted a provider event: %', v_outcome;
  end if;

  update public.campaigns set reward_per_view = 1, starts_at = now() + interval '1 day'
    where id = '20000000-0000-4000-8000-000000000101';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-before-start', 'placement-member-a',
    'impression', now(), 'provider-before-start'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Not-yet-started campaign accepted a provider event: %', v_outcome;
  end if;

  update public.campaigns set starts_at = now() - interval '1 day', ends_at = now() - interval '1 second'
    where id = '20000000-0000-4000-8000-000000000101';
  select outcome into v_outcome from public.persist_provider_event_candidate(
    'fixture-provider-a', 'provider-after-end', 'placement-member-a',
    'impression', now(), 'provider-after-end'
  );
  if v_outcome <> 'event_not_eligible' then
    raise exception 'Expired campaign accepted a provider event: %', v_outcome;
  end if;

  -- Restore only mutable budget/date fields on the active disposable fixture.
  update public.campaigns
    set sponsor_budget = 250, member_pool = 100,
        reward_per_view = 1, starts_at = now() - interval '1 day',
        ends_at = now() + interval '1 day'
    where id = '20000000-0000-4000-8000-000000000101';
end
$campaign_lifecycle$;

-- No event-ingestion path may create a reward-ledger row.
  if exists (
    select 1 from public.reward_ledger
    where view_id in (
      select id from public.campaign_views
      where provider_event_id = 'provider-event-001'
    )
  ) then
    raise exception 'Provider ingestion unexpectedly created a reward-ledger credit';
  end if;
end
$provider_persistence$;

-- The RPC is restricted to the service-role claim even when called by a privileged SQL session.
do $provider_authz$
declare
  v_failed boolean := false;
begin
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  begin
    perform * from public.persist_provider_event_candidate(
      'fixture-provider-a', 'provider-event-unauthorized', 'placement-member-a',
      'impression', now(), 'provider-event-unauthorized'
    );
  exception when others then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'Authenticated client role was allowed to persist provider events';
  end if;
  perform set_config('request.jwt.claim.role', 'service_role', true);
end
$provider_authz$;

do $provider_event_pass$
begin
  raise notice 'PASS: provider ingestion is disabled by default; approved server mappings persist pending evidence; retries deduplicate; conflicting IDs, disabled placements, and client roles are rejected; no rewards are created';
end
$provider_event_pass$;
