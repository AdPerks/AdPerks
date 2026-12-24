import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224235000_reward_ledger_audit_and_reservations.sql', import.meta.url),
  'utf8'
);

test('reward ledger records immutable before-and-after audit snapshots', () => {
  assert.match(migration, /create table if not exists private\.reward_ledger_audit/);
  assert.match(migration, /old_entry jsonb/);
  assert.match(migration, /new_entry jsonb not null/);
  assert.match(migration, /after insert or update on public\.reward_ledger/);
  assert.match(migration, /auth\.uid\(\)/);
  assert.match(migration, /auth\.role\(\)/);
});

test('ledger financial facts cannot be rewritten and ledger rows cannot be deleted', () => {
  assert.match(migration, /before update or delete on public\.reward_ledger/);
  assert.match(migration, /Reward ledger entries cannot be deleted/);
  assert.match(migration, /Reward ledger financial facts are immutable/);
  assert.match(migration, /old\.status = 'pending' and new\.status in \('available', 'reversed'\)/);
  assert.match(migration, /old\.status = 'available' and new\.status in \('paid', 'reversed'\)/);
});

test('audit snapshots themselves are append-only and admin-readable only', () => {
  assert.match(migration, /before update or delete on private\.reward_ledger_audit/);
  assert.match(migration, /Reward ledger audit history is append-only/);
  assert.match(migration, /Admins can read reward ledger audit/);
  assert.match(migration, /revoke all on private\.reward_ledger_audit from public, anon, authenticated, service_role/);
});

test('campaign reservation reconciliation subtracts reversals from active reward credits', () => {
  assert.match(migration, /create or replace function private\.campaign_reserved_reward_amount/);
  assert.match(migration, /when rl\.entry_type = 'credit' then rl\.amount[\s\S]*?when rl\.entry_type = 'reversal' then -rl\.amount/);
  assert.match(migration, /rl\.status in \('pending', 'available', 'paid'\)/);
  assert.match(migration, /reversals exceeding its credits/);
  assert.match(migration, /v_reserved := private\.campaign_reserved_reward_amount\(v_view\.campaign_id\)/);
});

test('preview mode still blocks verification and no payout or production action is added', () => {
  assert.match(migration, /Campaign view verification and reward credits are disabled in preview mode/);
  assert.doesNotMatch(migration, /insert into public\.(payments|payouts)/i);
  assert.doesNotMatch(migration, /alter database|drop database|truncate table/i);
});
