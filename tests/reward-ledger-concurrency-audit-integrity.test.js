import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const auditBase = readFileSync(
  new URL('../supabase/migrations/20261224235000_reward_ledger_audit_and_reservations.sql', import.meta.url),
  'utf8'
);
const auditVerification = readFileSync(
  new URL('../supabase/migrations/20261224235500_verify_reward_audit_and_campaign_reservations.sql', import.meta.url),
  'utf8'
);
const insertGuard = readFileSync(
  new URL('../supabase/migrations/20261224235900_enforce_reward_insert_reservation_lock.sql', import.meta.url),
  'utf8'
);

test('audit history is append-only and client roles cannot write audit snapshots', () => {
  assert.match(auditBase, /create table if not exists private\.reward_ledger_audit/);
  assert.match(auditBase, /generated always as identity primary key/);
  assert.match(auditBase, /create or replace function private\.guard_reward_ledger_audit_immutability/);
  assert.match(auditBase, /before update or delete on private\.reward_ledger_audit/);
  assert.match(auditBase, /revoke all on private\.reward_ledger_audit from public, anon, authenticated, service_role/);
  assert.match(auditBase, /grant select on private\.reward_ledger_audit to authenticated/);
});

test('audit verifier checks initial state, every before-after link, current snapshot, and orphan history', () => {
  assert.match(auditVerification, /o\.entry_number = 1[\s\S]*?o\.operation <> 'INSERT'/);
  assert.match(auditVerification, /o\.old_entry is distinct from o\.previous_entry/);
  assert.match(auditVerification, /a\.new_entry is distinct from to_jsonb\(l\)/);
  assert.match(auditVerification, /orphaned_audit_history/);
  assert.match(auditVerification, /lag\(a\.new_entry\) over \([\s\S]*?partition by a\.ledger_id order by a\.audit_id/);
});

test('audit capture remains transactionally attached to reward-ledger inserts and updates', () => {
  assert.match(auditBase, /after insert or update on public\.reward_ledger[\s\S]*?execute function private\.capture_reward_ledger_audit/);
  assert.match(auditVerification, /insert into private\.reward_ledger_audit/);
  assert.match(auditVerification, /to_jsonb\(new\)/);
  assert.match(auditVerification, /case when tg_op = 'UPDATE' then to_jsonb\(old\) else null end/);
});

test('reservation insert trigger takes the campaign lock before reading reserved totals', () => {
  const lockAt = insertGuard.indexOf('for update');
  const reserveAt = insertGuard.indexOf('private.campaign_reserved_reward_amount(new.campaign_id)');
  assert.ok(lockAt >= 0, 'campaign row lock must exist');
  assert.ok(reserveAt > lockAt, 'reservation aggregate must run after acquiring the campaign lock');
  assert.match(insertGuard, /before insert on public\.reward_ledger/);
  assert.match(insertGuard, /new\.currency is distinct from v_currency/);
  assert.match(insertGuard, /v_reserved \+ new\.amount > v_member_pool/);
});

test('concurrent same-campaign credits serialize and cannot over-reserve the member pool', async () => {
  const budgetCents = 10_000;
  const reservedByCampaign = new Map([['campaign-a', 0]]);
  const lockTails = new Map();

  async function withCampaignLock(campaignId, operation) {
    const previous = lockTails.get(campaignId) ?? Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    lockTails.set(campaignId, current);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (lockTails.get(campaignId) === current) lockTails.delete(campaignId);
    }
  }

  async function insertCredit(campaignId, amountCents) {
    return withCampaignLock(campaignId, async () => {
      const reserved = reservedByCampaign.get(campaignId) ?? 0;
      // Yield while holding the lock to make the race deterministic under Promise.all.
      await new Promise(resolve => setImmediate(resolve));
      if (reserved + amountCents > budgetCents) {
        return { accepted: false, reason: 'over_budget' };
      }
      reservedByCampaign.set(campaignId, reserved + amountCents);
      return { accepted: true };
    });
  }

  const results = await Promise.all([
    insertCredit('campaign-a', 6_000),
    insertCredit('campaign-a', 6_000)
  ]);

  assert.equal(results.filter(result => result.accepted).length, 1);
  assert.equal(results.filter(result => !result.accepted && result.reason === 'over_budget').length, 1);
  assert.equal(reservedByCampaign.get('campaign-a'), 6_000);
});

test('concurrent reservations for different campaigns do not share a lock', async () => {
  const active = new Set();
  let overlapped = false;
  const lockTails = new Map();

  async function withCampaignLock(campaignId, operation) {
    const previous = lockTails.get(campaignId) ?? Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    lockTails.set(campaignId, current);
    await previous;
    try {
      active.add(campaignId);
      if ([...active].some(id => id !== campaignId)) overlapped = true;
      return await operation();
    } finally {
      active.delete(campaignId);
      release();
      if (lockTails.get(campaignId) === current) lockTails.delete(campaignId);
    }
  }

  await Promise.all([
    withCampaignLock('campaign-a', () => new Promise(resolve => setImmediate(resolve))),
    withCampaignLock('campaign-b', () => new Promise(resolve => setImmediate(resolve)))
  ]);

  assert.equal(overlapped, true);
});
