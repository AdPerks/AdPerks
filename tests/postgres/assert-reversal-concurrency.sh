#!/usr/bin/env bash
set -euo pipefail

# Every client below is a separate psql process/transaction against the
# disposable PostgreSQL service. The deliberate holds make the second
# transaction wait on the same campaign/source locks held by the first.

# One source credit, one stable request key, two independent retries.
# Seed the source in a committed transaction before either retry starts.
psql -v ON_ERROR_STOP=1 <<'SQL'
insert into public.reward_ledger (
  id, user_id, campaign_id, entry_type, amount, currency, status
) values (
  '10000000-0000-4000-8000-000000000007',
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000004',
  'credit', 20.00, 'PHP', 'available'
);
SQL

psql -v ON_ERROR_STOP=1 <<'SQL' >/tmp/adperks-reversal-idempotency-a.log 2>&1 &
begin;
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000004',
  'reversal', 7.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000007', 'concurrent-same-key'
);
select pg_sleep(0.8);
commit;
SQL
pid_a=$!

psql -v ON_ERROR_STOP=1 <<'SQL' >/tmp/adperks-reversal-idempotency-b.log 2>&1 &
begin;
select pg_sleep(0.15);
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000004',
  'reversal', 8.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000007', 'concurrent-same-key'
);
commit;
SQL
pid_b=$!

set +e
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e

if [[ "$status_a" -ne 0 || "$status_b" -eq 0 ]]; then
  cat /tmp/adperks-reversal-idempotency-a.log /tmp/adperks-reversal-idempotency-b.log
  echo "Expected first reversal to commit and conflicting same-key request to fail." >&2
  exit 1
fi

# The exact same request remains a safe no-op after the conflicting retry.
psql -v ON_ERROR_STOP=1 <<'SQL'
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000004',
  'reversal', 7.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000007', 'concurrent-same-key'
);
SQL

psql -v ON_ERROR_STOP=1 <<'SQL'
do $reversal_count$
declare
  v_ledger_rows integer;
  v_audit_rows integer;
begin
  select count(*) into v_ledger_rows
    from public.reward_ledger
    where entry_type = 'reversal'
      and reversal_of_ledger_id = '10000000-0000-4000-8000-000000000007'
      and idempotency_key = 'concurrent-same-key';

  select count(*) into v_audit_rows
    from private.reward_ledger_audit a
    join public.reward_ledger l on l.id = a.ledger_id
    where l.entry_type = 'reversal'
      and l.reversal_of_ledger_id = '10000000-0000-4000-8000-000000000007'
      and l.idempotency_key = 'concurrent-same-key';

  if v_ledger_rows <> 1 or v_audit_rows <> 1 then
    raise exception 'Concurrent same-key retry must create one ledger row and one audit row; got ledger %, audit %',
      v_ledger_rows, v_audit_rows;
  end if;
end
$reversal_count$;
SQL

# The existing 50 PHP source credit has already been partially reversed by
# 25 PHP. Two different 15 PHP requests race for the remaining 25 PHP:
# exactly one must commit, and the other must fail after rechecking the total.
psql -v ON_ERROR_STOP=1 <<'SQL' >/tmp/adperks-reversal-partial-a.log 2>&1 &
begin;
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000003',
  'reversal', 15.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000005', 'concurrent-partial-a'
);
select pg_sleep(0.8);
commit;
SQL
pid_c=$!

psql -v ON_ERROR_STOP=1 <<'SQL' >/tmp/adperks-reversal-partial-b.log 2>&1 &
begin;
select pg_sleep(0.15);
insert into public.reward_ledger (
  user_id, campaign_id, entry_type, amount, currency, status,
  reversal_of_ledger_id, idempotency_key
) values (
  '30000000-0000-4000-8000-000000000008',
  '20000000-0000-4000-8000-000000000003',
  'reversal', 15.00, 'PHP', 'available',
  '10000000-0000-4000-8000-000000000005', 'concurrent-partial-b'
);
commit;
SQL
pid_d=$!

set +e
wait "$pid_c"; status_c=$?
wait "$pid_d"; status_d=$?
set -e

if ! { [[ "$status_c" -eq 0 && "$status_d" -ne 0 ]] || [[ "$status_d" -eq 0 && "$status_c" -ne 0 ]]; }; then
  cat /tmp/adperks-reversal-partial-a.log /tmp/adperks-reversal-partial-b.log
  echo "Expected exactly one concurrent partial reversal to commit." >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 <<'SQL'
select set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', false);
do $$
declare
  v_count integer;
  v_total numeric(14,2);
  v_audit_count integer;
  v_issues integer;
begin
  select count(*), coalesce(sum(amount), 0)
    into v_count, v_total
    from public.reward_ledger
    where entry_type = 'reversal'
      and reversal_of_ledger_id = '10000000-0000-4000-8000-000000000005';

  select count(*) into v_audit_count
    from private.reward_ledger_audit a
    join public.reward_ledger l on l.id = a.ledger_id
    where l.entry_type = 'reversal'
      and l.reversal_of_ledger_id = '10000000-0000-4000-8000-000000000005';

  if v_count <> 3 or v_total <> 40.00 or v_audit_count <> 3 then
    raise exception 'Concurrent partial reversal invariant failed: ledger rows %, total %, audit rows %',
      v_count, v_total, v_audit_count;
  end if;

  select count(*) into v_issues from private.verify_reward_ledger_audit();
  if v_issues <> 0 then
    raise exception 'Concurrent reversal writes left % audit-chain verification issues', v_issues;
  end if;
end
$$;
SQL

echo "PASS: concurrent same-key retries produced exactly one reversal/audit event; concurrent partial reversals committed exactly one request without exceeding the source credit."
