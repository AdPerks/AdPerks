import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileCampaignReservationPortfolio } from '../lib/campaign-reward-reservations.js';

test('reconciles multiple campaigns independently and aggregates exact remaining pools', () => {
  const result = reconcileCampaignReservationPortfolio([
    { id: 'campaign-a', memberPool: '100.00', currency: 'PHP' },
    { id: 'campaign-b', memberPool: '50.00', currency: 'PHP' },
    { id: 'campaign-c', memberPool: '0.00', currency: 'PHP' }
  ], [
    { campaign_id: 'campaign-a', status: 'pending', entry_type: 'credit', amount: '25.25', currency: 'PHP' },
    { campaign_id: 'campaign-a', status: 'available', entry_type: 'reversal', amount: '5.25', currency: 'PHP' },
    { campaign_id: 'campaign-b', status: 'paid', entry_type: 'credit', amount: '10.10', currency: 'PHP' }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.campaigns['campaign-a'].reserved, 20);
  assert.equal(result.campaigns['campaign-b'].reserved, 10.10);
  assert.equal(result.campaigns['campaign-c'].reserved, 0);
  assert.equal(result.totalReserved, 30.10);
  assert.equal(result.totalRemaining, 119.90);
});

test('rejects ledger rows that do not belong to a requested campaign', () => {
  const result = reconcileCampaignReservationPortfolio([
    { id: 'campaign-a', memberPool: '20.00', currency: 'PHP' }
  ], [
    { campaign_id: 'campaign-missing', status: 'pending', entry_type: 'credit', amount: '1.00', currency: 'PHP' }
  ]);

  assert.equal(result.valid, false);
  assert.equal(result.totalReserved, null);
  assert.ok(result.issues.includes('orphan_ledger_row:0'));
});

test('rejects duplicate campaign identifiers and currency mismatches', () => {
  const duplicate = reconcileCampaignReservationPortfolio([
    { id: 'campaign-a', memberPool: '20.00' },
    { id: 'campaign-a', memberPool: '20.00' }
  ], []);
  const mismatch = reconcileCampaignReservationPortfolio([
    { id: 'campaign-a', memberPool: '20.00', currency: 'PHP' }
  ], [
    { campaign_id: 'campaign-a', status: 'pending', entry_type: 'credit', amount: '1.00', currency: 'USD' }
  ]);

  assert.equal(duplicate.valid, false);
  assert.ok(duplicate.issues.includes('duplicate_campaign_id:campaign-a'));
  assert.equal(mismatch.valid, false);
  assert.ok(mismatch.issues.includes('currency_mismatch:campaign-a:0'));
});

test('withholds portfolio totals if any campaign exceeds its own member pool', () => {
  const result = reconcileCampaignReservationPortfolio([
    { id: 'campaign-a', memberPool: '10.00' },
    { id: 'campaign-b', memberPool: '5.00' }
  ], [
    { campaign_id: 'campaign-a', status: 'pending', entry_type: 'credit', amount: '2.00' },
    { campaign_id: 'campaign-b', status: 'pending', entry_type: 'credit', amount: '5.01' }
  ]);

  assert.equal(result.valid, false);
  assert.equal(result.totalReserved, null);
  assert.ok(result.issues.includes('campaign-b:reservation_exceeds_member_pool'));
});
