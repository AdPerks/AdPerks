import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224235900_enforce_reward_insert_reservation_lock.sql', import.meta.url),
  'utf8'
);

test('every reward-ledger insert locks its campaign before reservation calculation', () => {
  assert.match(migration, /before insert on public\.reward_ledger/);
  assert.match(migration, /from public\.campaigns as c[\s\S]*?where c\.id = new\.campaign_id[\s\S]*?for update/);
  assert.match(migration, /private\.campaign_reserved_reward_amount\(new\.campaign_id\)/);
});

test('insert guard prevents over-budget credits and reversals beyond reserved funds', () => {
  assert.match(migration, /v_reserved \+ new\.amount > v_member_pool/);
  assert.match(migration, /v_reserved - new\.amount < 0/);
  assert.match(migration, /Reward-ledger credit exceeds the campaign member pool/);
  assert.match(migration, /Reward-ledger reversal exceeds the campaign reserved balance/);
});

test('insert guard rejects currency mismatch and missing campaigns', () => {
  assert.match(migration, /new\.currency is distinct from v_currency/);
  assert.match(migration, /Campaign not found while reserving a reward-ledger entry/);
});

test('trigger function is private, fixed-search-path, and has no payment side effects', () => {
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/);
  assert.match(migration, /revoke all on function private\.guard_reward_ledger_reservation_insert\(\) from public, anon, authenticated, service_role/);
  assert.doesNotMatch(migration, /insert into public\.(payments|payouts)/i);
  assert.doesNotMatch(migration, /drop database|truncate table/i);
});
