import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileCampaignReservations } from '../lib/campaign-reward-reservations.js';

test('reserves pending, available, and paid credits while subtracting active reversals', () => {
  const result = reconcileCampaignReservations([
    { status: 'pending', entry_type: 'credit', amount: '10.00' },
    { status: 'available', entry_type: 'credit', amount: '8.25' },
    { status: 'paid', entry_type: 'credit', amount: '4.00' },
    { status: 'available', entry_type: 'reversal', amount: '2.25' },
    { status: 'reversed', entry_type: 'credit', amount: '3.00' },
    { status: 'available', entry_type: 'debit', amount: '1.00' }
  ], '25.00');

  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.reserved, 20);
  assert.equal(result.remaining, 5);
});

test('flags reservations above the member pool instead of silently clamping', () => {
  const result = reconcileCampaignReservations([
    { status: 'pending', entry_type: 'credit', amount: '50.01' }
  ], '50.00');

  assert.equal(result.valid, false);
  assert.equal(result.reserved, null);
  assert.equal(result.remaining, null);
  assert.ok(result.issues.includes('reservation_exceeds_member_pool'));
});

test('rejects reversal totals that exceed campaign credits', () => {
  const result = reconcileCampaignReservations([
    { status: 'available', entry_type: 'credit', amount: '2.00' },
    { status: 'available', entry_type: 'reversal', amount: '2.01' }
  ], '10.00');

  assert.equal(result.valid, false);
  assert.ok(result.issues.includes('negative_reserved_amount'));
});

test('rejects malformed amounts and missing campaign pool values', () => {
  const malformed = reconcileCampaignReservations([
    { status: 'pending', entry_type: 'credit', amount: '1.001' }
  ], '10.00');
  const missingPool = reconcileCampaignReservations([], null);

  assert.equal(malformed.valid, false);
  assert.ok(malformed.issues.includes('invalid_amount:0'));
  assert.equal(missingPool.valid, false);
  assert.ok(missingPool.issues.includes('invalid_member_pool'));
});

test('uses exact centavo arithmetic for fractional reservations', () => {
  const result = reconcileCampaignReservations([
    { status: 'pending', entry_type: 'credit', amount: '0.10' },
    { status: 'available', entry_type: 'credit', amount: '0.20' },
    { status: 'available', entry_type: 'reversal', amount: '0.05' }
  ], '0.50');

  assert.equal(result.valid, true);
  assert.equal(result.reserved, 0.25);
  assert.equal(result.remaining, 0.25);
});
