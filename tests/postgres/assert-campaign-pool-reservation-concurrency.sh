#!/usr/bin/env bash
set -euo pipefail

: "\${PGHOST:=127.0.0.1}"
: "\${PGPORT:=5432}"
: "\${PGUSER:=postgres}"
: "\${PGPASSWORD:=postgres}"
: "\${PGDATABASE:=adperks_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

campaign_id="20000000-0000-4000-8000-000000000007"
lock_marker="/tmp/adperks-pool-reservation-lock-held"
reserve_log="/tmp/adperks-pool-reservation-insert.log"
shrink_log="/tmp/adperks-pool-reservation-shrink.log"
rm -f "$lock_marker" "$reserve_log" "$shrink_log"

psql -v ON_ERROR_STOP=1 <<SQL
insert into public.campaigns (id, member_pool, reward_per_view, currency, status)
values ('$campaign_id', 100.00, 10.00, 'PHP', 'active');
SQL

# Reward insertion locks the campaign row before checking the pool. A
# concurrent pool reduction must wait and then re-check the committed reserve.
psql -v ON_ERROR_STOP=1 -Atq >"$reserve_log" 2>&1 <<SQL &
begin;
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status
) values (
  '30000000-0000-4000-8000-000000000010',
  '$campaign_id',
  'credit', 60.00, 'PHP', 'pending'
);
\! touch "$lock_marker"
select pg_sleep(1);
commit;
SQL
reserve_pid=$!

for attempt in {1..100}; do
  [[ -f "$lock_marker" ]] && break
  sleep 0.05
done
if [[ ! -f "$lock_marker" ]]; then
  cat "$reserve_log"
  wait "$reserve_pid" || true
  echo "Reward reservation did not acquire the campaign row lock in time" >&2
  exit 1
fi

set +e
psql -v ON_ERROR_STOP=1 -Atq >"$shrink_log" 2>&1 <<SQL
update public.campaigns
set member_pool = 50.00
where id = '$campaign_id';
SQL
shrink_status=$?
wait "$reserve_pid"; reserve_status=$?
set -e

if [[ "$reserve_status" -ne 0 ]]; then
  cat "$reserve_log"
  echo "Expected the sixty-unit reward reservation to commit" >&2
  exit 1
fi
if [[ "$shrink_status" -eq 0 ]]; then
  cat "$shrink_log"
  echo "Campaign pool reduction incorrectly succeeded below the committed reservation" >&2
  exit 1
fi
if ! grep -q "cannot be reduced below committed reward reservations" "$shrink_log"; then
  cat "$shrink_log"
  echo "Pool reduction failed for an unexpected reason" >&2
  exit 1
fi

read -r final_pool final_reserved < <(psql -v ON_ERROR_STOP=1 -Atq -F ' ' -c "
select c.member_pool, private.campaign_reserved_reward_amount(c.id)
from public.campaigns c where c.id = '$campaign_id'
")
if [[ "$final_pool" != "100.00" || "$final_reserved" != "60.00" ]]; then
  echo "Expected pool/reserved values 100.00/60.00, got $final_pool/$final_reserved" >&2
  exit 1
fi

echo "PASS: a concurrent pool reduction waited for the reward insert and was rejected after the 60.00 reservation committed."
