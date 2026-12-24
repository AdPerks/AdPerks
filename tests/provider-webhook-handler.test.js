import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderWebhookHandler } from '../lib/provider-webhook-handler.js';

test('adapts a web Request and returns a no-store JSON Response', async () => {
  let received;
  const handler = createProviderWebhookHandler({
    gateway: {
      handle: async input => {
        received = input;
        return { status: 202, body: { ok: true, code: 'candidate_queued_for_review' } };
      }
    }
  });
  const raw = ' { "event" : "fixture" } ';
  const request = new Request('https://example.test/provider-hook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-provider-signature': 'fixture' },
    body: raw
  });
  const response = await handler(request);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await response.json(), { ok: true, code: 'candidate_queued_for_review' });
  assert.equal(new TextDecoder().decode(received.rawBody), raw);
  assert.equal(received.headers.get('x-provider-signature'), 'fixture');
});

test('returns gateway method and content-type rejections as HTTP responses', async () => {
  const handler = createProviderWebhookHandler({
    gateway: { handle: async input => ({
      status: input.method === 'POST' ? 415 : 405,
      body: { ok: false, code: input.method === 'POST' ? 'unsupported_media_type' : 'method_not_allowed' }
    }) }
  });
  const getResponse = await handler(new Request('https://example.test/hook', { method: 'GET' }));
  assert.equal(getResponse.status, 405);
  assert.equal((await getResponse.json()).code, 'method_not_allowed');

  const mediaResponse = await handler(new Request('https://example.test/hook', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x'
  }));
  assert.equal(mediaResponse.status, 415);
  assert.equal((await mediaResponse.json()).code, 'unsupported_media_type');
});

test('fails closed when the gateway throws and rejects invalid construction', async () => {
  assert.throws(() => createProviderWebhookHandler(), /gateway\.handle/);
  const handler = createProviderWebhookHandler({
    gateway: { handle: async () => { throw new Error('unexpected'); } }
  });
  const response = await handler(new Request('https://example.test/hook', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  }));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'gateway_unavailable');
});
