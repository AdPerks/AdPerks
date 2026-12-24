#!/usr/bin/env bash
set -euo pipefail

: "${PGHOST:=127.0.0.1}"
: "${PGPORT:=5432}"
: "${PGUSER:=postgres}"
: "${PGPASSWORD:=postgres}"
: "${PGDATABASE:=adperks_test}"
export PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE

psql -v ON_ERROR_STOP=1 -f tests/postgres/fixture.sql

for migration in \
  supabase/migrations/20261224230000_enforce_campaign_lifecycle_transitions.sql \
  supabase/migrations/20261224235000_reward_ledger_audit_and_reservations.sql \
  supabase/migrations/20261224235500_verify_reward_audit_and_campaign_reservations.sql \
  supabase/migrations/20261224235900_enforce_reward_insert_reservation_lock.sql
do
  echo "::group::Apply isolated migration $migration"
  psql -v ON_ERROR_STOP=1 -f "$migration"
  echo "::endgroup::"
done

# Create a genuine pre-hash-chain audit row so the hash migration must backfill it.
psql -v ON_ERROR_STOP=1 <<'SQL'
insert into public.campaigns (id, member_pool, reward_per_view, currency, status)
values ('20000000-0000-4000-8000-000000000001', 100.00, 10.00, 'PHP', 'active');
insert into public.reward_ledger (id, user_id, campaign_id, entry_type, amount, currency, status)
values (
  '10000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  'credit', 10.00, 'PHP', 'pending'
);
SQL

echo "::group::Apply SHA-256 audit-chain migration"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261224235930_add_reward_ledger_audit_hash_chain.sql
echo "::endgroup::"

echo "::group::Apply source-linked idempotent reversal migration"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261224235940_add_idempotent_reward_reversals.sql
echo "::endgroup::"

echo "::group::Apply provider event idempotency index migrations"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261224210000_enforce_reward_event_idempotency.sql
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261224220000_scope_provider_event_idempotency.sql
echo "::endgroup::"

echo "::group::Apply disabled provider event ingestion migration"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261225010000_add_disabled_provider_event_ingestion.sql
echo "::endgroup::"

echo "::group::Apply audited provider configuration migration"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261225020000_audit_provider_configuration.sql
echo "::endgroup::"

echo "::group::Apply provider configuration audit hash-chain migration"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261225030000_hash_provider_configuration_audit.sql
echo "::endgroup::"

echo "::group::Apply campaign reservation floor guard"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261225040000_guard_campaign_member_pool_reservations.sql
echo "::endgroup::"

echo "::group::Apply member profile ownership migration"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261225050000_create_member_profiles.sql
echo "::endgroup::"

echo "::group::Verify admin provider configuration and immutable audit history"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-provider-configuration-audit.sql
echo "::endgroup::"

echo "::group::Verify provider audit hash integrity and role boundaries"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-provider-audit-integrity.sql
echo "::endgroup::"

echo "::group::Verify provider event persistence, placement mapping, and idempotency"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-provider-event-ingestion.sql
echo "::endgroup::"

echo "::group::Verify concurrent provider event deduplication"
bash tests/postgres/assert-provider-event-concurrency.sh
echo "::endgroup::"

echo "::group::Verify concurrent provider configuration changes versus ingestion"
bash tests/postgres/assert-provider-config-ingestion-concurrency.sh
echo "::endgroup::"

echo "::group::Run PostgreSQL ledger lifecycle checks"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-ledger-lifecycle.sql
echo "::endgroup::"

echo "::group::Verify concurrent campaign pool reduction versus reward reservation"
bash tests/postgres/assert-campaign-pool-reservation-concurrency.sh
echo "::endgroup::"

echo "::group::Verify concurrent stale campaign lifecycle updates"
bash tests/postgres/assert-campaign-lifecycle-concurrency.sh
echo "::endgroup::"

echo "::group::Run source-linked reversal, idempotency, and rollback checks"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-reversal-invariants.sql
echo "::endgroup::"

echo "::group::Verify concurrent idempotent and partial reversals"
bash tests/postgres/assert-reversal-concurrency.sh
echo "::endgroup::"

echo "::group::Verify audit verifier authorization"
bash tests/postgres/assert-audit-authorization.sh
echo "::endgroup::"

echo "::group::Verify concurrent cross-campaign portfolio reconciliation"
bash tests/postgres/assert-portfolio-concurrency.sh
echo "::endgroup::"

echo "::group::Verify PostgreSQL hash-chain backfill and append"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-hash-chain.sql
echo "::endgroup::"

echo "::group::Verify audit rollback and committed hash-chain recovery"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-audit-rollback-recovery.sql
echo "::endgroup::"

echo "::group::Verify PostgreSQL hash-chain tamper detection"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-hash-chain-tamper.sql
echo "::endgroup::"

echo "::group::Run real concurrent reservation transactions"
set +e
psql -v ON_ERROR_STOP=1 <<'SQL' > /tmp/adperks-reservation-a.log 2>&1 &
begin;
select pg_sleep(0.25);
insert into public.reward_ledger (user_id, campaign_id, entry_type, amount, currency, status)
values (
  '30000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002',
  'credit', 60.00, 'PHP', 'pending'
);
select pg_sleep(0.75);
commit;
SQL
pid_a=$!
psql -v ON_ERROR_STOP=1 <<'SQL' > /tmp/adperks-reservation-b.log 2>&1 &
begin;
select pg_sleep(0.25);
insert into public.reward_ledger (user_id, campaign_id, entry_type, amount, currency, status)
values (
  '30000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000002',
  'credit', 60.00, 'PHP', 'pending'
);
select pg_sleep(0.75);
commit;
SQL
pid_b=$!
wait "$pid_a"; status_a=$?
wait "$pid_b"; status_b=$?
set -e

if ! { [[ "$status_a" -eq 0 && "$status_b" -ne 0 ]] || [[ "$status_b" -eq 0 && "$status_a" -ne 0 ]]; }; then
  cat /tmp/adperks-reservation-a.log /tmp/adperks-reservation-b.log
  echo "Expected exactly one concurrent reservation transaction to commit." >&2
  exit 1
fi

psql -v ON_ERROR_STOP=1 <<'SQL'
do $$
declare
  v_count integer;
  v_total numeric(14,2);
begin
  select count(*), coalesce(sum(amount), 0)
    into v_count, v_total
    from public.reward_ledger
    where campaign_id = '20000000-0000-4000-8000-000000000002';
  if v_count <> 1 or v_total <> 60.00 then
    raise exception 'Concurrent reservation guard failed: count %, total %', v_count, v_total;
  end if;
end
$$;
SQL
echo "PASS: two real PostgreSQL sessions raced; exactly one sixty-unit reservation committed against a 100-unit pool."
echo "::endgroup::"

echo "::group::Verify member profile ownership and update flow"
psql -v ON_ERROR_STOP=1 -f tests/postgres/assert-member-profiles.sql
echo "::endgroup::"
