import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProviderCampaignResolver,
  createProviderEventPersistence
} from '../lib/provider-event-persistence.js';

test('requires a server-side Supabase RPC client', () => {
  assert.throws(() => createProviderCampaignResolver(), /server-side Supabase client/);
  assert.throws(() => createProviderEventPersistence({ supabase: {} }), /server-side Supabase client/);
});

test('resolves campaign and eligibility only from server-side placement RPC', async () => {
  const calls = [];
  const resolver = createProviderCampaignResolver({
    supabase: {
      rpc: async (name, args) => {
        calls.push({ name, args });
        return { data: [{
          campaign_id: 'server-campaign',
          campaign_status: 'active',
          funded: true,
          provider_eligible: true
        }], error: null };
      }
    }
  });
  assert.deepEqual(await resolver({
    providerName: 'approved-provider',
    placementRef: 'opaque-placement',
    eventType: 'impression'
  }), {
    id: 'server-campaign',
    status: 'active',
    funded: true,
    providerEligible: true
  });
  assert.deepEqual(calls, [{
    name: 'resolve_provider_event_placement',
    args: {
      p_provider_name: 'approved-provider',
      p_placement_ref: 'opaque-placement',
      p_event_type: 'impression'
    }
  }]);
});

test('resolver returns no campaign for disabled or unknown server mappings', async () => {
  const resolver = createProviderCampaignResolver({
    supabase: { rpc: async () => ({ data: [], error: null }) }
  });
  assert.equal(await resolver({
    providerName: 'not-configured',
    placementRef: 'unknown',
    eventType: 'impression'
  }), null);
});

test('resolver propagates database errors without inventing eligibility', async () => {
  const resolver = createProviderCampaignResolver({
    supabase: { rpc: async () => ({ data: null, error: new Error('database unavailable') }) }
  });
  await assert.rejects(() => resolver({
    providerName: 'provider',
    placementRef: 'placement',
    eventType: 'impression'
  }), /database unavailable/);
});

test('persists normalized candidate through the atomic server-side RPC', async () => {
  let call;
  const persist = createProviderEventPersistence({
    supabase: {
      rpc: async (name, args) => {
        call = { name, args };
        return { data: [{
          outcome: 'persisted',
          campaign_view_id: 'view-1',
          campaign_id: 'server-campaign',
          user_id: 'server-member'
        }], error: null };
      }
    }
  });
  const result = await persist({
    providerName: 'provider-a',
    providerEventId: 'event-1',
    placementRef: 'placement-1',
    campaignId: 'untrusted-campaign-field',
    eventType: 'impression',
    occurredAt: 1_800_000_000_000,
    verificationReference: 'event-1',
    rewardAmount: 999999
  });
  assert.deepEqual(result, {
    persisted: true,
    campaignId: 'server-campaign',
    userId: 'server-member'
  });
  assert.deepEqual(call, {
    name: 'persist_provider_event_candidate',
    args: {
      p_provider_name: 'provider-a',
      p_provider_event_id: 'event-1',
      p_placement_ref: 'placement-1',
      p_event_type: 'impression',
      p_occurred_at: '2027-01-15T08:00:00.000Z',
      p_verification_reference: 'event-1'
    }
  });
  assert.equal('p_campaign_id' in call.args, false);
  assert.equal('p_user_id' in call.args, false);
  assert.equal('p_reward_amount' in call.args, false);
});

test('maps duplicate, disabled, ineligible, and conflicting database outcomes safely', async t => {
  for (const [outcome, expected] of [
    ['duplicate', { duplicate: true, campaignId: 'campaign', userId: 'member' }],
    ['provider_disabled', { rejected: true, code: 'provider_disabled' }],
    ['event_not_eligible', { rejected: true, code: 'event_not_eligible' }],
    ['stale_or_future_event', { rejected: true, code: 'stale_or_future_event' }]
  ]) {
    await t.test(outcome, async () => {
      const persist = createProviderEventPersistence({
        supabase: { rpc: async () => ({
          data: [{ outcome, campaign_id: 'campaign', user_id: 'member' }],
          error: null
        }) }
      });
      assert.deepEqual(await persist({
        providerName: 'provider',
        providerEventId: 'event',
        placementRef: 'placement',
        eventType: 'impression',
        occurredAt: 1_800_000_000_000,
        verificationReference: 'event'
      }), expected);
    });
  }

  const conflict = createProviderEventPersistence({
    supabase: { rpc: async () => ({
      data: [{ outcome: 'idempotency_conflict' }],
      error: null
    }) }
  });
  await assert.rejects(() => conflict({
    providerName: 'provider',
    providerEventId: 'event',
    placementRef: 'placement',
    eventType: 'impression',
    occurredAt: 1_800_000_000_000,
    verificationReference: 'event'
  }), /reused with a different authenticated payload/);
});

test('rejects invalid event timestamps before database writes', async () => {
  let calls = 0;
  const persist = createProviderEventPersistence({
    supabase: { rpc: async () => { calls++; return { data: [], error: null }; } }
  });
  for (const occurredAt of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, '1800000000000']) {
    await assert.rejects(() => persist({ occurredAt }), /occurredAt/);
  }
  assert.equal(calls, 0);
});
