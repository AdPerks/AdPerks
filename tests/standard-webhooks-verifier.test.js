import test from 'node:test';
import assert from 'node:assert/strict';
import { createStandardWebhookVerifier } from '../lib/standard-webhooks-verifier.js';
import { createProviderEventGateway } from '../lib/provider-event-gateway.js';
import { createProviderWebhookHandler } from '../lib/provider-webhook-handler.js';

const now = 1_800_000_000_000;
const nowSeconds = Math.floor(now / 1000);
const secretBytes = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
const secret = 'whsec_' + btoa(String.fromCharCode(...secretBytes));

async function signedHeaders(rawBody, {
  id = 'evt-standard-001',
  timestamp = String(nowSeconds),
  secretMaterial = secretBytes
} = {}) {
  const key = await crypto.subtle.importKey(
    'raw', secretMaterial, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const prefix = new TextEncoder().encode(id + '.' + timestamp + '.');
  const payload = new Uint8Array(prefix.byteLength + rawBody.byteLength);
  payload.set(prefix);
  payload.set(rawBody, prefix.byteLength);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
  const encoded = btoa(String.fromCharCode(...signature));
  return new Headers({
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': 'v1,' + encoded
  });
}

test('verifies Standard Webhooks HMAC-SHA256 over the exact raw bytes', async () => {
  const rawBody = new TextEncoder().encode(' { "type" : "ad.impression" } ');
  const headers = await signedHeaders(rawBody);
  const verify = createStandardWebhookVerifier({ secret, now: () => now });
  assert.equal(await verify({ rawBody, headers }), true);
  assert.equal(await verify({ rawBody: new TextEncoder().encode('{"type":"ad.impression"}'), headers }), false);
});

test('rejects altered body, event id, timestamp, and invalid signature', async () => {
  const rawBody = new TextEncoder().encode('{"data":"trusted"}');
  const headers = await signedHeaders(rawBody);
  const verify = createStandardWebhookVerifier({ secret, now: () => now });

  assert.equal(await verify({ rawBody, headers }), true);
  assert.equal(await verify({
    rawBody,
    headers: new Headers({
      'webhook-id': 'different-event',
      'webhook-timestamp': String(nowSeconds),
      'webhook-signature': headers.get('webhook-signature')
    })
  }), false);
  assert.equal(await verify({
    rawBody,
    headers: new Headers({
      'webhook-id': 'evt-standard-001',
      'webhook-timestamp': String(nowSeconds),
      'webhook-signature': 'v1,' + btoa('not-a-valid-hmac')
    })
  }), false);
});

test('rejects missing, malformed, stale, and future-dated webhook headers', async () => {
  const rawBody = new TextEncoder().encode('{}');
  const verify = createStandardWebhookVerifier({ secret, now: () => now });
  assert.equal(await verify({ rawBody, headers: new Headers() }), false);

  for (const timestamp of ['not-a-time', '-1', '1'.repeat(13), String(nowSeconds - 301), String(nowSeconds + 301)]) {
    const headers = await signedHeaders(rawBody, { timestamp });
    assert.equal(await verify({ rawBody, headers }), false, 'timestamp ' + timestamp);
  }

  const boundaryHeaders = await signedHeaders(rawBody, { timestamp: String(nowSeconds - 300) });
  assert.equal(await verify({ rawBody, headers: boundaryHeaders }), true);
});

test('supports overlapping v1 signatures during secret rotation', async () => {
  const rawBody = new TextEncoder().encode('{"type":"event"}');
  const wrongSecret = Uint8Array.from({ length: 32 }, (_, index) => 255 - index);
  const wrong = await signedHeaders(rawBody, { secretMaterial: wrongSecret });
  const right = await signedHeaders(rawBody);
  const headers = new Headers({
    'webhook-id': right.get('webhook-id'),
    'webhook-timestamp': right.get('webhook-timestamp'),
    'webhook-signature': wrong.get('webhook-signature') + ' ' + right.get('webhook-signature')
  });
  const verify = createStandardWebhookVerifier({ secret, now: () => now });
  assert.equal(await verify({ rawBody, headers }), true);
});

test('validates secret, clock, tolerance, and Web Crypto configuration', () => {
  const weakSecret = 'whsec_' + btoa(String.fromCharCode(...new Uint8Array(16)));
  const oversizedSecret = 'whsec_' + btoa(String.fromCharCode(...new Uint8Array(65)));
  for (const invalid of ['', 'secret', 'whsec_', 'whsec_YQ==', 'whsec_%%%', weakSecret, oversizedSecret]) {
    assert.throws(() => createStandardWebhookVerifier({ secret: invalid }), /secret|base64|bytes/i);
  }
  assert.throws(() => createStandardWebhookVerifier({ secret, toleranceSeconds: -1 }), /toleranceSeconds/);
  assert.throws(() => createStandardWebhookVerifier({ secret, toleranceSeconds: 3601 }), /toleranceSeconds/);
  assert.throws(() => createStandardWebhookVerifier({ secret, now: 1 }), /now must be a function/);
  assert.throws(() => createStandardWebhookVerifier({ secret, subtle: null }), /Web Crypto/);
});

test('real signature verification reaches only the review-candidate persistence boundary', async () => {
  const rawBody = new TextEncoder().encode(JSON.stringify({
    eventId: 'evt-standard-e2e',
    placementRef: 'placement-configured-server-side',
    eventType: 'impression',
    occurredAt: now,
    campaignId: 'attacker-campaign',
    rewardAmount: 999999
  }));
  const headers = await signedHeaders(rawBody);
  const candidates = [];
  let parsed = 0;
  const verifySignature = createStandardWebhookVerifier({ secret, now: () => now });
  const gateway = createProviderEventGateway({
    providerName: 'standard-webhooks-fixture',
    now: () => now,
    verifySignature,
    parseEvent: async ({ rawBody: bytes }) => {
      parsed++;
      return JSON.parse(new TextDecoder().decode(bytes));
    },
    resolveCampaign: async ({ placementRef }) => ({
      id: placementRef === 'placement-configured-server-side' ? 'server-campaign' : 'unexpected',
      status: 'active',
      funded: true,
      providerEligible: true
    }),
    persistCandidateEvent: async candidate => {
      candidates.push(candidate);
      return { persisted: true };
    }
  });
  const handler = createProviderWebhookHandler({ gateway });
  const request = new Request('https://example.test/provider-hook', {
    method: 'POST',
    headers: new Headers([...headers, ['content-type', 'application/json']]),
    body: rawBody
  });

  const response = await handler(request);
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true, code: 'candidate_queued_for_review' });
  assert.equal(parsed, 1);
  assert.deepEqual(candidates, [{
    providerName: 'standard-webhooks-fixture',
    providerEventId: 'evt-standard-e2e',
    placementRef: 'placement-configured-server-side',
    campaignId: 'server-campaign',
    eventType: 'impression',
    occurredAt: now,
    verificationSource: 'server_provider_signature',
    verificationReference: 'evt-standard-e2e'
  }]);

  const invalidHeaders = new Headers(headers);
  invalidHeaders.set('webhook-signature', 'v1,' + btoa('invalid'));
  const invalidResponse = await handler(new Request('https://example.test/provider-hook', {
    method: 'POST',
    headers: new Headers([...invalidHeaders, ['content-type', 'application/json']]),
    body: rawBody
  }));
  assert.equal(invalidResponse.status, 401);
  assert.equal(parsed, 1);
  assert.equal(candidates.length, 1);
});
