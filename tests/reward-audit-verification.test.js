import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224235500_verify_reward_audit_and_campaign_reservations.sql', import.meta.url),
  'utf8'
);

test('audit verifier detects missing, orphaned, discontinuous, and stale snapshots', () => {
  assert.match(migration, /create or replace function private\.verify_reward_ledger_audit/);
  assert.match(migration, /invalid_initial_snapshot/);
  assert.match(migration, /broken_snapshot_chain/);
  assert.match(migration, /missing_audit_history/);
  assert.match(migration, /latest_snapshot_mismatch/);
  assert.match(migration, /orphaned_audit_history/);
  assert.match(migration, /lag\(a\.new_entry\) over/);
  assert.match(migration, /to_jsonb\(l\)/);
});

test('audit verification is admin-authorized and returns no ledger snapshots', () => {
  assert.match(migration, /Only an authorized AdPerks administrator can verify reward audit history/);
  assert.match(migration, /returns table \(ledger_id uuid, issue text\)/);
  assert.match(migration, /grant execute on function private\.verify_reward_ledger_audit\(\) to authenticated/);
  assert.doesNotMatch(migration, /returns table \([^)]*new_entry jsonb/i);
});

test('single-campaign reservations lock the campaign row before aggregating ledger entries', () => {
  assert.match(migration, /perform 1[\s\S]*?from public\.campaigns as c[\s\S]*?for update[\s\S]*?select[\s\S]*?from public\.campaigns as c[\s\S]*?left join public\.reward_ledger/);
  assert.match(migration, /currency mismatch/);
});

test('portfolio reconciliation locks campaign rows in deterministic order and validates each budget', () => {
  assert.match(migration, /create or replace function private\.reconcile_campaign_reward_reservations\(p_campaign_ids uuid\[\]\)/);
  assert.match(migration, /order by c\.id[\s\S]*?for update/);
  assert.match(migration, /reservation_exceeds_member_pool/);
  assert.match(migration, /currency_mismatch/);
  assert.match(migration, /Duplicate campaign IDs are not allowed/);
  assert.match(migration, /One or more campaign IDs do not exist/);
});

test('audit actor metadata avoids deprecated auth.role and migration has no live writes', () => {
  assert.match(migration, /auth\.jwt\(\) ->> 'role'/);
  assert.doesNotMatch(migration, /auth\.role\(\)/);
  assert.doesNotMatch(migration, /insert into public\.(payments|payouts)/i);
  assert.doesNotMatch(migration, /drop database|truncate table/i);
});
