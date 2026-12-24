import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRewardLedger } from '../lib/reward-ledger-reconciliation.js';

test('reconciles available, pending, paid, and reversed entries in exact centavos', () => {
  const result = summarizeRewardLedger([
    { view_id: 'v1', status: 'available', entry_type: 'credit', amount: '10.10' },
    { view_id: null, status: 'available', entry_type: 'debit', amount: '2.05' },
    { view_id: 'v2', status: 'pending', entry_type: 'credit', amount: '3.25' },
    { view_id: null, status: 'paid', entry_type: 'credit', amount: '8.00' },
    { view_id: null, status: 'paid', entry_type: 'debit', amount: '1.50' },
    { view_id: 'v3', status: 'reversed', entry_type: 'credit', amount: '4.75' },
    { view_id: null, status: 'available', entry_type: 'reversal', amount: '1.00' }
  ]);
  assert.equal(result.valid, true);
  assert.deepEqual(result.issues, []);
  assert.equal(result.available, 7.05);
  assert.equal(result.pending, 3.25);
  assert.equal(result.paid, 6.5);
  assert.equal(result.reversed, 5.75);
});

test('hides balances when an entry is malformed or has an invalid amount', () => {
  const result = summarizeRewardLedger([
    { status: 'available', entry_type: 'credit', amount: '12.345' },
    { status: 'unknown', entry_type: 'credit', amount: '2.00' }
  ]);
  assert.equal(result.valid, false);
  assert.equal(result.available, null);
  assert.ok(result.issues.includes('invalid_amount:0'));
  assert.ok(result.issues.includes('invalid_entry:1'));
});

test('detects duplicate view references and negative net balances', () => {
  const result = summarizeRewardLedger([
    { view_id: 'same-view', status: 'available', entry_type: 'credit', amount: '1.00' },
    { view_id: 'same-view', status: 'available', entry_type: 'debit', amount: '2.00' }
  ]);
  assert.equal(result.valid, false);
  assert.equal(result.available, null);
  assert.ok(result.issues.includes('duplicate_view:same-view'));
  assert.ok(result.issues.includes('negative_available_balance'));
});

test('rejects zero, negative, excessive precision, and database-overflow amounts', () => {
  for (const amount of ['0', '-1.00', '1.001', '1000000000000.00']) {
    const result = summarizeRewardLedger([{ status: 'pending', entry_type: 'credit', amount }]);
    assert.equal(result.valid, false, 'amount ' + amount + ' must be rejected');
    assert.equal(result.pending, null);
  }
});

test('accepts the maximum database numeric entry without unsafe arithmetic', () => {
  const result = summarizeRewardLedger([
    { status: 'available', entry_type: 'credit', amount: '999999999999.99' }
  ]);
  assert.equal(result.valid, true);
  assert.equal(result.available, 999999999999.99);
});


test('reversal entries reduce the balance bucket they are posted against', () => {
  const result = summarizeRewardLedger([
    { view_id: 'pending-credit', status: 'pending', entry_type: 'credit', amount: '10.00' },
    { view_id: null, status: 'pending', entry_type: 'reversal', amount: '2.00' },
    { view_id: 'available-credit', status: 'available', entry_type: 'credit', amount: '8.00' },
    { view_id: null, status: 'available', entry_type: 'reversal', amount: '3.00' },
    { view_id: null, status: 'paid', entry_type: 'credit', amount: '5.00' },
    { view_id: null, status: 'paid', entry_type: 'reversal', amount: '1.00' }
  ]);
  assert.equal(result.valid, true);
  assert.equal(result.pending, 8);
  assert.equal(result.available, 5);
  assert.equal(result.paid, 4);
  assert.equal(result.reversed, 6);
});

test('rejects reversal entries that exceed the balance bucket they reverse', () => {
  const result = summarizeRewardLedger([
    { view_id: null, status: 'available', entry_type: 'reversal', amount: '0.01' }
  ]);
  assert.equal(result.valid, false);
  assert.equal(result.available, null);
  assert.ok(result.issues.includes('negative_available_balance'));
});
