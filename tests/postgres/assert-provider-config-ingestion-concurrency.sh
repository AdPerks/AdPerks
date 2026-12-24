#!/usr/bin/env bash
set -euo pipefail

: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=5432}"
: "${PGUSER:=postgres}"
: "${PGPASSWORD:=postgres}"
: "${PGDATABASE:=adperks_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

provider="fixture-provider-a"
admin_id="30000000-0000-4000-8000-000000000103"
campaign_id="20000000-0000-4000-8000-000000000101"
member_id="30000000-0000-4000-8000-000000000101"

run_event() {
  local event_id="$1"
  local placement_ref="${2:-placement-member-a}"
  psql -v ON_ERROR_STOP=1 -Atq <<SQL
select set_config('request.jwt.claim.role', 'service_role', false);
select outcome
from public.persist_provider_event_candidate(
  '$provider', '$event_id', '$placement_ref',
  'impression', now(), '$event_id'
);
SQL
}

# An administrator revokes policy while an event request is trying to read the
# provider row. FOR SHARE in ingestion must wait for the admin transaction and
# then observe the revoked policy rather than accepting the event.
psql -v ON_ERROR_STOP=1 -Atq >/tmp/adperks-provider-policy-admin.log 2>&1 <<SQL &
begin;
select set_config('request.jwt.claims',
  '{"sub":"$admin_id","app_metadata":{"role":"admin"}}', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select public.admin_configure_provider_ingestion(
  '$provider', false, '{}'::text[],
  'Concurrent policy revocation versus provider ingestion test'
);
select pg_sleep(1);
commit;
SQL
admin_pid=$!
sleep 0.2
policy_outcome="$(run_event provider-policy-race-event | grep -E '^(provider_disabled|persisted|duplicate|event_not_eligible)$' | tail -n 1)"
wait "$admin_pid"
if [[ "$policy_outcome" != "provider_disabled" ]]; then
  cat /tmp/adperks-provider-policy-admin.log
  echo "Expected provider_disabled after concurrent policy revocation; got: $policy_outcome" >&2
  exit 1
fi

# Restore only the disposable CI fixture so the placement race can be tested.
psql -v ON_ERROR_STOP=1 <<SQL
update private.provider_ingestion_providers
set incentivized_traffic_approved = true,
    policy_approved_at = now(),
    policy_approved_by = '$admin_id',
    allowed_event_types = array['impression']::text[],
    enabled = true,
    updated_at = now()
where provider_name = '$provider';
update private.provider_placements
set enabled = true
where provider_name = '$provider'
  and placement_ref = 'placement-member-a';
SQL

# A placement remap/revocation holds a row lock. The ingestion transaction must
# wait and reject the event after the admin operation commits.
psql -v ON_ERROR_STOP=1 -Atq >/tmp/adperks-provider-placement-admin.log 2>&1 <<SQL &
begin;
select set_config('request.jwt.claims',
  '{"sub":"$admin_id","app_metadata":{"role":"admin"}}', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select public.admin_configure_provider_placement(
  '$provider', 'placement-member-a', '$campaign_id', '$member_id',
  'Concurrent placement remap versus provider ingestion test'
);
select pg_sleep(1);
commit;
SQL
admin_pid=$!
sleep 0.2
placement_outcome="$(run_event provider-placement-race-event | grep -E '^(provider_disabled|persisted|duplicate|event_not_eligible)$' | tail -n 1)"
wait "$admin_pid"
if [[ "$placement_outcome" != "event_not_eligible" ]]; then
  cat /tmp/adperks-provider-placement-admin.log
  echo "Expected event_not_eligible after concurrent placement change; got: $placement_outcome" >&2
  exit 1
fi

# Campaign lifecycle changes must also serialize against provider ingestion.
# Use an isolated campaign so this test does not reopen a terminal campaign fixture.
lifecycle_campaign_id="20000000-0000-4000-8000-000000000103"
lifecycle_member_id="30000000-0000-4000-8000-000000000103"
lifecycle_placement="placement-campaign-lifecycle-race"

psql -v ON_ERROR_STOP=1 <<SQL
insert into auth.users (id, email)
values ('$lifecycle_member_id', 'provider-lifecycle-race@example.invalid')
on conflict (id) do nothing;

insert into public.campaigns (
  id, member_pool, reward_per_view, currency, status, sponsor_budget, starts_at, ends_at
) values (
  '$lifecycle_campaign_id', 100.00, 1.00, 'PHP', 'active', 250.00,
  now() - interval '1 day', now() + interval '1 day'
);

update private.provider_ingestion_providers
set incentivized_traffic_approved = true,
    policy_approved_at = now(),
    policy_approved_by = '$admin_id',
    allowed_event_types = array['impression']::text[],
    enabled = true,
    updated_at = now()
where provider_name = '$provider';

insert into private.provider_placements (
  provider_name, placement_ref, campaign_id, user_id, enabled
) values (
  '$provider', '$lifecycle_placement', '$lifecycle_campaign_id',
  '$lifecycle_member_id', true
);
SQL

# Hold the campaign row lock while ingestion tries to resolve its placement.
# The event must wait, re-check the committed paused state, and be rejected.
psql -v ON_ERROR_STOP=1 -Atq >/tmp/adperks-provider-campaign-admin.log 2>&1 <<SQL &
begin;
update public.campaigns
set status = 'paused'
where id = '$lifecycle_campaign_id';
select pg_sleep(1);
commit;
SQL
campaign_admin_pid=$!
sleep 0.2
campaign_outcome="$(run_event provider-campaign-pause-race-event "$lifecycle_placement" | grep -E '^(provider_disabled|persisted|duplicate|event_not_eligible)
# default expected outside disposable tests.
psql -v ON_ERROR_STOP=1 <<SQL
update private.provider_ingestion_providers set enabled = false
where provider_name in ('fixture-provider-a', 'fixture-provider-b');
update private.provider_placements set enabled = false
where provider_name in ('fixture-provider-a', 'fixture-provider-b');
do \$provider_race_assertions\$
begin
  if exists (
    select 1 from public.campaign_views
    where provider_event_id in ('provider-policy-race-event', 'provider-placement-race-event')
  ) then
    raise exception 'A concurrent policy/placement change allowed an ineligible event to persist';
  end if;
  if exists (
    select 1 from private.provider_ingestion_providers
    where provider_name in ('fixture-provider-a', 'fixture-provider-b') and enabled
  ) or exists (
    select 1 from private.provider_placements
    where provider_name in ('fixture-provider-a', 'fixture-provider-b') and enabled
  ) then
    raise exception 'Provider concurrency test left a fixture provider or placement enabled';
  end if;
end
\$provider_race_assertions\$;
SQL

echo "PASS: concurrent policy revocation serialized before ingestion; concurrent placement remap serialized before ingestion; both events rejected; all fixture providers and placements left disabled."
 | tail -n 1)"
wait "$campaign_admin_pid"
if [[ "$campaign_outcome" != "event_not_eligible" ]]; then
  cat /tmp/adperks-provider-campaign-admin.log
  echo "Expected event_not_eligible after concurrent campaign pause; got: $campaign_outcome" >&2
  exit 1
fi

# End with all fixture providers and placements disabled, matching the safe
# default expected outside disposable tests.
psql -v ON_ERROR_STOP=1 <<SQL
update private.provider_ingestion_providers set enabled = false
where provider_name in ('fixture-provider-a', 'fixture-provider-b');
update private.provider_placements set enabled = false
where provider_name in ('fixture-provider-a', 'fixture-provider-b');
do \$provider_race_assertions\$
begin
  if exists (
    select 1 from public.campaign_views
    where provider_event_id in ('provider-policy-race-event', 'provider-placement-race-event')
  ) then
    raise exception 'A concurrent policy/placement change allowed an ineligible event to persist';
  end if;
  if exists (
    select 1 from private.provider_ingestion_providers
    where provider_name in ('fixture-provider-a', 'fixture-provider-b') and enabled
  ) or exists (
    select 1 from private.provider_placements
    where provider_name in ('fixture-provider-a', 'fixture-provider-b') and enabled
  ) then
    raise exception 'Provider concurrency test left a fixture provider or placement enabled';
  end if;
end
\$provider_race_assertions\$;
SQL

echo "PASS: concurrent policy revocation serialized before ingestion; concurrent placement remap serialized before ingestion; both events rejected; all fixture providers and placements left disabled."
