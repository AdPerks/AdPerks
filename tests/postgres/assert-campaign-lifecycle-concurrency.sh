#!/usr/bin/env bash
set -euo pipefail

: "\${PGHOST:=127.0.0.1}"
: "\${PGPORT:=5432}"
: "\${PGUSER:=postgres}"
: "\${PGPASSWORD:=postgres}"
: "\${PGDATABASE:=adperks_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

campaign_id="20000000-0000-4000-8000-000000000006"
lock_marker="/tmp/adperks-campaign-lifecycle-lock-held"
admin_log="/tmp/adperks-campaign-lifecycle-admin.log"
stale_log="/tmp/adperks-campaign-lifecycle-stale.log"
rm -f "$lock_marker" "$admin_log" "$stale_log"

psql -v ON_ERROR_STOP=1 <<SQL
insert into public.campaigns (id, member_pool, reward_per_view, currency, status)
values ('$campaign_id', 100.00, 10.00, 'PHP', 'active');
SQL

# The first administrator wins the active-state compare-and-set and holds the
# row lock. The competing stale update must wait, re-check status, and affect 0 rows.
psql -v ON_ERROR_STOP=1 -Atq >"$admin_log" 2>&1 <<SQL &
begin;
update public.campaigns
set status = 'paused'
where id = '$campaign_id' and status = 'active';
\! touch "$lock_marker"
select pg_sleep(1);
commit;
SQL
admin_pid=$!

for attempt in {1..100}; do
  [[ -f "$lock_marker" ]] && break
  sleep 0.05
done
if [[ ! -f "$lock_marker" ]]; then
  cat "$admin_log"
  wait "$admin_pid" || true
  echo "First lifecycle update did not acquire its row lock in time" >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 -Atq >"$stale_log" 2>&1 <<SQL
update public.campaigns
set status = 'completed'
where id = '$campaign_id' and status = 'active';
SQL
wait "$admin_pid"

if ! grep -qx 'UPDATE 1' "$admin_log"; then
  cat "$admin_log"
  echo "Expected first campaign lifecycle compare-and-set to update one row" >&2
  exit 1
fi
if ! grep -qx 'UPDATE 0' "$stale_log"; then
  cat "$stale_log"
  echo "Expected stale competing lifecycle update to affect zero rows" >&2
  exit 1
fi

final_status="$(psql -v ON_ERROR_STOP=1 -Atq -c "select status from public.campaigns where id = '$campaign_id'")"
if [[ "$final_status" != "paused" ]]; then
  echo "Expected winning campaign status paused, got: $final_status" >&2
  exit 1
fi

echo "PASS: concurrent campaign lifecycle compare-and-set preserved the winning pause; stale competing transition affected zero rows."
