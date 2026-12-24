#!/usr/bin/env bash
set -euo pipefail

: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=5432}"
: "${PGUSER:=postgres}"
: "${PGPASSWORD:=postgres}"
: "${PGDATABASE:=adperks_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

event_id="provider-concurrent-event-001"
event_time="$(psql -v ON_ERROR_STOP=1 -Atq -c "select now()")"

run_delivery() {
  local log_file="$1"
  psql -v ON_ERROR_STOP=1 -Atq >"$log_file" 2>&1 <<SQL
select set_config('request.jwt.claim.role', 'service_role', false);
select outcome
from public.persist_provider_event_candidate(
  'fixture-provider-a',
  '$event_id',
  'placement-member-a',
  'impression',
  '$event_time'::timestamptz,
  '$event_id'
);
SQL
}

set +e
run_delivery /tmp/adperks-provider-event-a.log &
pid_a=$!
run_delivery /tmp/adperks-provider-event-b.log &
pid_b=$!
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e

if [[ "$status_a" -ne 0 || "$status_b" -ne 0 ]]; then
  cat /tmp/adperks-provider-event-a.log /tmp/adperks-provider-event-b.log
  echo "Concurrent provider event delivery returned a database error." >&2
  exit 1
fi

outcomes="$(cat /tmp/adperks-provider-event-a.log /tmp/adperks-provider-event-b.log | grep -E '^(persisted|duplicate)$' | sort | tr '\n' ' ')"
if [[ "$outcomes" != "duplicate persisted " ]]; then
  cat /tmp/adperks-provider-event-a.log /tmp/adperks-provider-event-b.log
  echo "Expected one persisted and one duplicate outcome, got: $outcomes" >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 <<SQL
do \$provider_concurrency\$
declare
  v_count integer;
begin
  select count(*) into v_count
    from public.campaign_views
    where provider_name = 'fixture-provider-a'
      and provider_event_id = 'provider-concurrent-event-001';
  if v_count <> 1 then
    raise exception 'Concurrent provider delivery created % campaign views; expected exactly one', v_count;
  end if;
  if exists (
    select 1 from public.reward_ledger
    where view_id in (
      select id from public.campaign_views
      where provider_name = 'fixture-provider-a'
        and provider_event_id = 'provider-concurrent-event-001'
    )
  ) then
    raise exception 'Concurrent provider ingestion created a reward-ledger row';
  end if;
end
\$provider_concurrency\$;
SQL

echo "PASS: concurrent provider deliveries returned one persisted and one duplicate result, with exactly one pending campaign view and no reward credit."
