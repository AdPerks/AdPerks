#!/usr/bin/env bash
set -euo pipefail

# Both sessions request the same portfolio in opposite caller-supplied order.
# The database function must lock campaign rows in deterministic ID order.
psql -v ON_ERROR_STOP=1 <<'SQL' >/tmp/adperks-portfolio-a.log 2>&1 &
select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
begin;
select count(*) from private.reconcile_campaign_reward_reservations(array[
  '20000000-0000-4000-8000-000000000003'::uuid,
  '20000000-0000-4000-8000-000000000004'::uuid
]);
select pg_sleep(0.5);
commit;
SQL
pid_a=$!

psql -v ON_ERROR_STOP=1 <<'SQL' >/tmp/adperks-portfolio-b.log 2>&1 &
select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
begin;
select count(*) from private.reconcile_campaign_reward_reservations(array[
  '20000000-0000-4000-8000-000000000004'::uuid,
  '20000000-0000-4000-8000-000000000003'::uuid
]);
select pg_sleep(0.5);
commit;
SQL
pid_b=$!

set +e
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e
if [[ "$status_a" -ne 0 || "$status_b" -ne 0 ]]; then
  cat /tmp/adperks-portfolio-a.log /tmp/adperks-portfolio-b.log
  echo "Concurrent cross-campaign reconciliation failed or deadlocked." >&2
  exit 1
fi

echo "PASS: concurrent portfolio reconciliations completed with reversed input order and deterministic row locks."
