import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderEventGateway } from '../lib/provider-event-gateway.js';

const now = 1_800_000_000_000;
const validEvent = {
  eventId: 'evt-123',
  placementRef: 'placement-abc',
  eventType: 'impression',
  occurredAt: now - 1_000,
  // Deliberately hostile fields: the gateway must not use these.
  campaignId: 'client-chosen-campaign',
  rewardAmount: 999999
};

function setup(overrides = {}) {
  const calls = { verifiedBytes: null, candidates: [], resolved: [] };
  const gateway = createProviderEventGateway({
    providerName: 'test-provider',
    now: () => now,
    verifySignature: async ({ rawBody }) => {
      calls.verifiedBytes = rawBody;
      return true;
    },
    parseEvent: async () => ({ ...validEvent }),
    resolveCampaign: async input => {
      calls.resolved.push(input);
      return { id: 'server-mapped-campaign', status: 'active', funded: true, providerEligible: true };
    },
    persistCandidateEvent: async candidate => {
      calls.candidates.push(candidate);
      return { persisted: true };
    },
    ...overrides
  });
  return { gateway, calls };
}

test('validates provider namespace and event-time policy configuration at construction', () => {
  for (const providerName of ['', '   ', ' padded ', 'x'.repeat(65), null]) {
    assert.throws(() => setup({ providerName }), /providerName must be a non-empty canonical string/);
  }
  for (const maxEventAgeMs of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => setup({ maxEventAgeMs }), /maxEventAgeMs must be a non-negative safe integer/);
  }
  for (const futureSkewMs of [-1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => setup({ futureSkewMs }), /futureSkewMs must be a non-negative safe integer/);
  }
  assert.doesNotThrow(() => setup({ providerName: 'x'.repeat(64), maxEventAgeMs: 0, futureSkewMs: 0 }));
});

const request = rawBody => ({
  method: 'POST',
  contentType: 'application/json; charset=utf-8',
  headers: { 'x-test-signature': 'fixture' },
  rawBody: rawBody ?? Buffer.from('{"provider":"fixture"}')
});

test('authenticates the exact raw request bytes before parsing or resolving campaign', async () => {
  const { gateway, calls } = setup();
  const raw = Buffer.from(' { "provider" : "fixture" } ');
  const result = await gateway.handle(request(raw));
  assert.equal(result.body.code, 'candidate_queued_for_review');
  assert.deepEqual(Buffer.from(calls.verifiedBytes), raw);
  assert.equal(calls.candidates.length, 1);
});

test('rejects invalid signatures without parsing, mapping, or persistence', async () => {
  let parsed = false;
  const { gateway, calls } = setup({
    verifySignature: async () => false,
    parseEvent: async () => { parsed = true; return validEvent; }
  });
  const result = await gateway.handle(request());
  assert.equal(result.status, 401);
  assert.equal(parsed, false);
  assert.equal(calls.resolved.length, 0);
  assert.equal(calls.candidates.length, 0);
});

test('rejects wrong method, content type, empty and oversized payloads before verification', async () => {
  let verified = 0;
  const { gateway } = setup({ verifySignature: async () => { verified++; return true; }, maxBodyBytes: 8 });
  assert.equal((await gateway.handle({ ...request(), method: 'GET' })).status, 405);
  assert.equal((await gateway.handle({ ...request(), contentType: 'text/plain' })).status, 415);
  assert.equal((await gateway.handle({ ...request(), rawBody: '' })).status, 400);
  assert.equal((await gateway.handle({ ...request(), rawBody: '123456789' })).status, 413);
  assert.equal(verified, 0);
});

test('rejects missing event identifiers and stale or future timestamps', async () => {
  const missing = setup({ parseEvent: async () => ({ ...validEvent, eventId: '' }) });
  assert.equal((await missing.gateway.handle(request())).body.code, 'invalid_event');
  const stale = setup({ parseEvent: async () => ({ ...validEvent, occurredAt: now - 600_001 }) });
  assert.equal((await stale.gateway.handle(request())).body.code, 'stale_or_future_event');
  const future = setup({ parseEvent: async () => ({ ...validEvent, occurredAt: now + 60_001 }) });
  assert.equal((await future.gateway.handle(request())).body.code, 'stale_or_future_event');
});

test('uses server-side placement mapping and fails closed for inactive or unfunded campaigns', async () => {
  const { gateway, calls } = setup({
    resolveCampaign: async input => {
      calls.resolved.push(input);
      return { id: 'server-mapped-campaign', status: 'paused', funded: false, providerEligible: true };
    }
  });
  const result = await gateway.handle(request());
  assert.equal(result.body.code, 'event_not_eligible');
  assert.equal(calls.resolved[0].placementRef, 'placement-abc');
  assert.equal(calls.candidates.length, 0);
});

test('persists only normalized server-mapped evidence and never client reward amounts', async () => {
  const { gateway, calls } = setup();
  await gateway.handle(request());
  assert.deepEqual(calls.candidates[0], {
    providerName: 'test-provider',
    providerEventId: 'evt-123',
    placementRef: 'placement-abc',
    campaignId: 'server-mapped-campaign',
    eventType: 'impression',
    occurredAt: now - 1_000,
    verificationSource: 'server_provider_signature',
    verificationReference: 'evt-123'
  });
  assert.equal('rewardAmount' in calls.candidates[0], false);
  assert.equal('campaignId' in calls.candidates[0] && calls.candidates[0].campaignId === validEvent.campaignId, false);
});

test('acknowledges duplicate delivery without writing a second candidate', async () => {
  let writes = 0;
  const { gateway } = setup({ persistCandidateEvent: async () => { writes++; return { duplicate: true }; } });
  const result = await gateway.handle(request());
  assert.equal(result.body.code, 'duplicate_acknowledged');
  assert.equal(writes, 1);
});

test('fails closed on campaign lookup and persistence failures', async () => {
  const lookup = setup({ resolveCampaign: async () => { throw new Error('offline'); } });
  assert.equal((await lookup.gateway.handle(request())).status, 503);
  const persistence = setup({ persistCandidateEvent: async () => { throw new Error('offline'); } });
  assert.equal((await persistence.gateway.handle(request())).body.code, 'persistence_failed');
});

test('never creates a reward or bypasses the separate review workflow', async () => {
  const { gateway, calls } = setup();
  const result = await gateway.handle(request());
  assert.equal(result.body.code, 'candidate_queued_for_review');
  assert.equal(calls.candidates[0].verificationSource, 'server_provider_signature');
  assert.equal('reward' in calls.candidates[0], false);
  assert.equal('amount' in calls.candidates[0], false);
});

test('rejects non-finite and non-numeric event timestamps before campaign lookup', async t => {
  for (const occurredAt of [NaN, Infinity, -Infinity, '1800000000000', null]) {
    await t.test(String(occurredAt), async () => {
      const { gateway, calls } = setup({
        parseEvent: async () => ({ ...validEvent, occurredAt })
      });
      const result = await gateway.handle(request());
      assert.equal(result.status, 400);
      assert.equal(result.body.code, 'invalid_event');
      assert.equal(calls.resolved.length, 0);
      assert.equal(calls.candidates.length, 0);
    });
  }
});

test('returns service unavailable when the trusted clock is invalid', async () => {
  const { gateway, calls } = setup({ now: () => NaN });
  const result = await gateway.handle(request());
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'clock_unavailable');
  assert.equal(calls.resolved.length, 0);
  assert.equal(calls.candidates.length, 0);
});

test('returns service unavailable when the trusted clock throws', async () => {
  const { gateway, calls } = setup({ now: () => { throw new Error('clock failure'); } });
  const result = await gateway.handle(request());
  assert.equal(result.status, 503);
  assert.equal(result.body.code, 'clock_unavailable');
  assert.equal(calls.resolved.length, 0);
  assert.equal(calls.candidates.length, 0);
});

test('rejects fractional, negative, and unsafe event timestamps before lookup', async t => {
  for (const occurredAt of [now - 0.5, -1, Number.MAX_SAFE_INTEGER + 1]) {
    await t.test(String(occurredAt), async () => {
      const { gateway, calls } = setup({
        parseEvent: async () => ({ ...validEvent, occurredAt })
      });
      const result = await gateway.handle(request());
      assert.equal(result.status, 400);
      assert.equal(result.body.code, 'invalid_event');
      assert.equal(calls.resolved.length, 0);
      assert.equal(calls.candidates.length, 0);
    });
  }
});

test('rejects unsafe trusted clock values without campaign lookup', async t => {
  for (const clockValue of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const { gateway, calls } = setup({ now: () => clockValue });
    const result = await gateway.handle(request());
    assert.equal(result.status, 503);
    assert.equal(result.body.code, 'clock_unavailable');
    assert.equal(calls.resolved.length, 0);
    assert.equal(calls.candidates.length, 0);
  }
});
