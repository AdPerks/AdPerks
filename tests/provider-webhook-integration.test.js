import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderEventGateway } from '../lib/provider-event-gateway.js';
import { createProviderWebhookHandler } from '../lib/provider-webhook-handler.js';

const now = 1_800_000_000_000;
const event = {
  eventId: 'integration-event-001',
  placementRef: 'server-configured-placement',
  eventType: 'impression',
  occurredAt: now - 1_000,
  campaignId: 'untrusted-client-campaign',
  rewardAmount: 999999
};

function createHarness({
  signatureValid = true,
  campaign = { id: 'server-campaign-001', status: 'active', funded: true, providerEligible: true },
  persistResult = { persisted: true },
  lookupError = null,
  persistError = null
} = {}) {
  const calls = { verified: 0, parsed: 0, resolved: [], persisted: [], rewardWrites: 0 };
  const gateway = createProviderEventGateway({
    providerName: 'integration-fixture',
    now: () => now,
    verifySignature: async ({ rawBody, headers }) => {
      calls.verified++;
      assert.ok(rawBody instanceof Uint8Array);
      assert.equal(headers.get('x-fixture-signature'), 'valid-fixture-signature');
      return signatureValid;
    },
    parseEvent: async ({ rawBody }) => {
      calls.parsed++;
      return JSON.parse(new TextDecoder().decode(rawBody));
    },
    resolveCampaign: async input => {
      calls.resolved.push(input);
      if (lookupError) throw lookupError;
      return campaign;
    },
    persistCandidateEvent: async candidate => {
      calls.persisted.push(candidate);
      if (persistError) throw persistError;
      return persistResult;
    }
  });
  const handler = createProviderWebhookHandler({ gateway });
  return { handler, calls };
}

function request(payload = event) {
  return new Request('https://example.test/provider-callback', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-fixture-signature': 'valid-fixture-signature'
    },
    body: JSON.stringify(payload)
  });
}

test('HTTP adapter and gateway integrate: valid signed event becomes a review candidate only', async () => {
  const { handler, calls } = createHarness();
  const response = await handler(request());
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true, code: 'candidate_queued_for_review' });
  assert.equal(calls.verified, 1);
  assert.equal(calls.parsed, 1);
  assert.deepEqual(calls.resolved, [{
    providerName: 'integration-fixture',
    placementRef: 'server-configured-placement',
    eventType: 'impression'
  }]);
  assert.deepEqual(calls.persisted[0], {
    providerName: 'integration-fixture',
    providerEventId: 'integration-event-001',
    placementRef: 'server-configured-placement',
    campaignId: 'server-campaign-001',
    eventType: 'impression',
    occurredAt: now - 1_000,
    verificationSource: 'server_provider_signature',
    verificationReference: 'integration-event-001'
  });
  assert.equal(calls.rewardWrites, 0);
});

test('invalid signature stops before parsing, campaign lookup, and candidate persistence', async () => {
  const { handler, calls } = createHarness({ signatureValid: false });
  const response = await handler(request());
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, 'invalid_signature');
  assert.equal(calls.parsed, 0);
  assert.equal(calls.resolved.length, 0);
  assert.equal(calls.persisted.length, 0);
  assert.equal(calls.rewardWrites, 0);
});

test('client-supplied campaign and reward fields never cross the trust boundary', async () => {
  const { handler, calls } = createHarness();
  await handler(request({ ...event, campaignId: 'attacker-campaign', rewardAmount: 500000 }));
  assert.equal(calls.persisted[0].campaignId, 'server-campaign-001');
  assert.equal('rewardAmount' in calls.persisted[0], false);
  assert.equal(calls.rewardWrites, 0);
});

test('oversized event identifiers and references are rejected before campaign lookup', async t => {
  const cases = [
    { ...event, eventId: 'e'.repeat(257) },
    { ...event, placementRef: 'p'.repeat(513) },
    { ...event, eventType: 't'.repeat(65) }
  ];
  for (const payload of cases) {
    await t.test('rejects oversized event field', async () => {
      const { handler, calls } = createHarness();
      const response = await handler(request(payload));
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, 'invalid_event');
      assert.equal(calls.resolved.length, 0);
      assert.equal(calls.persisted.length, 0);
      assert.equal(calls.rewardWrites, 0);
    });
  }
});

test('non-canonical whitespace in provider identifiers is rejected before lookup', async t => {
  const cases = [
    { ...event, eventId: ' integration-event-001' },
    { ...event, eventId: 'integration-event-001 ' },
    { ...event, placementRef: ' server-configured-placement' },
    { ...event, eventType: 'impression ' }
  ];
  for (const payload of cases) {
    await t.test('rejects whitespace-padded identifier', async () => {
      const { handler, calls } = createHarness();
      const response = await handler(request(payload));
      assert.equal(response.status, 400);
      assert.equal((await response.json()).code, 'invalid_event');
      assert.equal(calls.resolved.length, 0);
      assert.equal(calls.persisted.length, 0);
      assert.equal(calls.rewardWrites, 0);
    });
  }
});

test('inactive, unfunded, or policy-ineligible campaign is acknowledged without persistence', async t => {
  for (const campaign of [
    { id: 'campaign-a', status: 'paused', funded: true, providerEligible: true },
    { id: 'campaign-b', status: 'active', funded: false, providerEligible: true },
    { id: 'campaign-c', status: 'active', funded: true, providerEligible: false }
  ]) {
    await t.test(campaign.id, async () => {
      const { handler, calls } = createHarness({ campaign });
      const response = await handler(request());
      assert.equal(response.status, 202);
      assert.equal((await response.json()).code, 'event_not_eligible');
      assert.equal(calls.persisted.length, 0);
      assert.equal(calls.rewardWrites, 0);
    });
  }
});

test('duplicate delivery is acknowledged without a second reward-side effect', async () => {
  const { handler, calls } = createHarness({ persistResult: { duplicate: true } });
  const first = await handler(request());
  const retry = await handler(request());
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).code, 'duplicate_acknowledged');
  assert.equal(calls.persisted.length, 2);
  assert.equal(calls.rewardWrites, 0);
});

test('campaign lookup and candidate persistence failures fail closed through HTTP', async t => {
  await t.test('campaign lookup failure', async () => {
    const { handler, calls } = createHarness({ lookupError: new Error('fixture lookup failure') });
    const response = await handler(request());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'campaign_lookup_failed');
    assert.equal(calls.persisted.length, 0);
    assert.equal(calls.rewardWrites, 0);
  });

  await t.test('candidate persistence failure', async () => {
    const { handler, calls } = createHarness({ persistError: new Error('fixture persistence failure') });
    const response = await handler(request());
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'persistence_failed');
    assert.equal(calls.rewardWrites, 0);
  });
});

test('candidate evidence is immutable and contains only server-mapped identifiers', async () => {
  const { handler, calls } = createHarness();
  const response = await handler(request({
    ...event,
    campaignId: 'attacker-campaign',
    rewardAmount: 0.01,
    providerName: 'attacker-provider',
    verificationSource: 'client-asserted'
  }));
  assert.equal(response.status, 202);
  const candidate = calls.persisted[0];
  assert.equal(Object.isFrozen(candidate), true);
  assert.equal(candidate.campaignId, 'server-campaign-001');
  assert.equal(candidate.providerName, 'integration-fixture');
  assert.equal(candidate.verificationSource, 'server_provider_signature');
  assert.equal('rewardAmount' in candidate, false);
  assert.equal('campaignId' in candidate && candidate.campaignId === 'attacker-campaign', false);
  assert.throws(() => { candidate.campaignId = 'attacker-campaign'; }, TypeError);
  assert.equal(candidate.campaignId, 'server-campaign-001');
  assert.equal(calls.rewardWrites, 0);
});
