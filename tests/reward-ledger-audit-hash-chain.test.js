import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/20261224235930_add_reward_ledger_audit_hash_chain.sql', import.meta.url),
  'utf8'
);
const baseMigration = readFileSync(
  new URL('../supabase/migrations/20261224235000_reward_ledger_audit_and_reservations.sql', import.meta.url),
  'utf8'
);
const reservationMigration = readFileSync(
  new URL('../supabase/migrations/20261224235900_enforce_reward_insert_reservation_lock.sql', import.meta.url),
  'utf8'
);

const GENESIS_HASH = '0'.repeat(64);

function hashEntry(entry) {
  const payload = {
    audit_id: entry.audit_id,
    ledger_id: entry.ledger_id,
    operation: entry.operation,
    actor_user_id: entry.actor_user_id,
    actor_role: entry.actor_role,
    old_entry: entry.old_entry,
    new_entry: entry.new_entry,
    transaction_id: entry.transaction_id,
    created_at_epoch: entry.created_at_epoch,
    previous_hash: entry.previous_hash
  };
  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

function buildChain(rows) {
  const latestByLedger = new Map();
  return rows.map(row => {
    const previous_hash = latestByLedger.get(row.ledger_id) ?? GENESIS_HASH;
    const entry = { ...row, previous_hash };
    entry.entry_hash = hashEntry(entry);
    latestByLedger.set(row.ledger_id, entry.entry_hash);
    return entry;
  });
}

function verifyChain(entries) {
  const latestByLedger = new Map();
  const issues = [];
  for (const entry of entries) {
    const expectedPrevious = latestByLedger.get(entry.ledger_id) ?? GENESIS_HASH;
    if (entry.previous_hash !== expectedPrevious) {
      issues.push({ ledger_id: entry.ledger_id, issue: 'broken_hash_chain' });
    }
    if (entry.entry_hash !== hashEntry(entry)) {
      issues.push({ ledger_id: entry.ledger_id, issue: 'invalid_entry_hash' });
    }
    latestByLedger.set(entry.ledger_id, entry.entry_hash);
  }
  return issues;
}

function makeRows(count = 3) {
  return Array.from({ length: count }, (_, index) => ({
    audit_id: index + 1,
    ledger_id: 'ledger-a',
    operation: index === 0 ? 'INSERT' : 'UPDATE',
    actor_user_id: 'admin-user',
    actor_role: 'authenticated',
    old_entry: index === 0 ? null : { status: index === 1 ? 'pending' : 'available' },
    new_entry: { id: 'ledger-a', status: ['pending', 'available', 'paid'][index] },
    transaction_id: 100 + index,
    created_at_epoch: 1_800_000_000 + index
  }));
}

test('migration uses built-in SHA-256 and does not add an extension or paid dependency', () => {
  assert.match(migration, /pg_catalog\.sha256\(/);
  assert.match(migration, /pg_catalog\.encode\(/);
  assert.match(migration, /pg_catalog\.jsonb_build_object\(/);
  assert.doesNotMatch(migration, /create extension|pgcrypto|http_request|net\./i);
});

test('existing audit rows are backfilled in per-ledger audit order before hashes become required', () => {
  assert.match(migration, /with recursive ordered_audit as/);
  assert.match(migration, /partition by a\.ledger_id order by a\.audit_id/);
  assert.match(migration, /ledger_position = 1/);
  assert.match(migration, /chain\.entry_hash as previous_hash/);
  assert.match(migration, /disable trigger reward_ledger_audit_append_only/);
  assert.match(migration, /enable trigger reward_ledger_audit_append_only/);
  assert.match(migration, /alter column previous_hash set not null/);
  assert.match(migration, /alter column entry_hash set not null/);
});

test('new audit inserts derive their previous hash and entry hash inside a before-insert trigger', () => {
  assert.match(migration, /create or replace function private\.chain_reward_ledger_audit_insert/);
  assert.match(migration, /where a\.ledger_id = new\.ledger_id[\s\S]*?order by a\.audit_id desc[\s\S]*?limit 1/);
  assert.match(migration, /new\.previous_hash := coalesce\(v_previous_hash, repeat\('0', 64\)\)/);
  assert.match(migration, /new\.entry_hash := private\.reward_ledger_audit_hash/);
  assert.match(migration, /before insert on private\.reward_ledger_audit/);
});

test('admin verifier checks missing hashes, broken links, and recomputed SHA-256 values', () => {
  assert.match(migration, /missing_or_malformed_hash/);
  assert.match(migration, /broken_hash_chain/);
  assert.match(migration, /invalid_entry_hash/);
  assert.match(migration, /o\.previous_hash is distinct from coalesce\(o\.prior_entry_hash, repeat\('0', 64\)\)/);
  assert.match(migration, /private\.reward_ledger_audit_hash\([\s\S]*?o\.previous_hash/);
  assert.match(migration, /Only an authorized AdPerks administrator can verify reward audit history/);
  assert.match(migration, /returns table \(ledger_id uuid, issue text\)/);
});

test('hash chain detects snapshot tampering, link tampering, and removal of a middle event', () => {
  const original = buildChain(makeRows());
  assert.deepEqual(verifyChain(original), []);

  const changedSnapshot = original.map(entry => ({ ...entry }));
  changedSnapshot[1].new_entry = { ...changedSnapshot[1].new_entry, status: 'paid' };
  assert.ok(verifyChain(changedSnapshot).some(issue => issue.issue === 'invalid_entry_hash'));

  const changedLink = original.map(entry => ({ ...entry }));
  changedLink[2].previous_hash = GENESIS_HASH;
  assert.ok(verifyChain(changedLink).some(issue => issue.issue === 'broken_hash_chain'));

  const removedMiddle = [original[0], original[2]];
  assert.ok(verifyChain(removedMiddle).some(issue => issue.issue === 'broken_hash_chain'));
});

test('independent ledger histories have independent genesis and chain heads', () => {
  const rows = [
    ...makeRows(2),
    { ...makeRows(1)[0], audit_id: 3, ledger_id: 'ledger-b' }
  ];
  const chain = buildChain(rows);
  assert.equal(chain[0].previous_hash, GENESIS_HASH);
  assert.equal(chain[1].previous_hash, chain[0].entry_hash);
  assert.equal(chain[2].previous_hash, GENESIS_HASH);
  assert.deepEqual(verifyChain(chain), []);
});

test('campaign insert guard still acquires the campaign row lock before reservation aggregation', () => {
  const lockAt = reservationMigration.indexOf('for update');
  const aggregateAt = reservationMigration.indexOf('private.campaign_reserved_reward_amount(new.campaign_id)');
  assert.ok(lockAt >= 0 && aggregateAt > lockAt);
  assert.match(reservationMigration, /before insert on public\.reward_ledger/);
  assert.match(reservationMigration, /v_reserved \+ new\.amount > v_member_pool/);
  assert.match(baseMigration, /before update or delete on private\.reward_ledger_audit/);
});

test('high-contention same-campaign reservation attempts never exceed the campaign budget', async () => {
  const budget = 10_000;
  const amount = 300;
  const reserved = new Map([['campaign-a', 0]]);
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

  async function reserve(campaignId) {
    return withCampaignLock(campaignId, async () => {
      const before = reserved.get(campaignId) ?? 0;
      await new Promise(resolve => setImmediate(resolve));
      if (before + amount > budget) return false;
      reserved.set(campaignId, before + amount);
      return true;
    });
  }

  const outcomes = await Promise.all(Array.from({ length: 40 }, () => reserve('campaign-a')));
  assert.equal(outcomes.filter(Boolean).length, 33);
  assert.equal(outcomes.filter(value => !value).length, 7);
  assert.equal(reserved.get('campaign-a'), 9_900);
  assert.ok(reserved.get('campaign-a') <= budget);
});

test('concurrent reservations on different campaigns can progress independently', async () => {
  const active = new Set();
  let overlapObserved = false;
  const lockTails = new Map();

  async function withCampaignLock(campaignId, operation) {
    const previous = lockTails.get(campaignId) ?? Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    lockTails.set(campaignId, current);
    await previous;
    try {
      active.add(campaignId);
      if ([...active].some(id => id !== campaignId)) overlapObserved = true;
      await operation();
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
  assert.equal(overlapObserved, true);
});
