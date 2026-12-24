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

test('rejects an oversized declared content length before reading the body', async () => {
  let reads = 0;
  const body = new ReadableStream({
    pull(controller) {
      reads++;
      controller.enqueue(new Uint8Array([1]));
    }
  }, { highWaterMark: 0 });
  const handler = createProviderWebhookHandler({
    gateway: { handle: async () => { throw new Error('gateway must not run'); } },
    maxBodyBytes: 4
  });
  const request = {
    method: 'POST',
    headers: new Headers({ 'content-type': 'application/json', 'content-length': '5' }),
    body,
    arrayBuffer: async () => new ArrayBuffer(0)
  };
  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).code, 'payload_too_large');
  assert.equal(reads, 0);
});

test('bounds chunked bodies without relying on content-length and cancels overflow', async () => {
  let cancelled = false;
  let gatewayCalls = 0;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.enqueue(new Uint8Array([4, 5, 6]));
    },
    cancel() { cancelled = true; }
  });
  const handler = createProviderWebhookHandler({
    gateway: { handle: async () => { gatewayCalls++; return { status: 202, body: { ok: true, code: 'queued' } }; } },
    maxBodyBytes: 5
  });
  const request = new Request('https://example.test/hook', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    duplex: 'half'
  });
  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).code, 'payload_too_large');
  assert.equal(cancelled, true);
  assert.equal(gatewayCalls, 0);
});

test('preserves payload-too-large response when stream cancellation rejects', async () => {
  let gatewayCalls = 0;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3]));
      controller.enqueue(new Uint8Array([4, 5, 6]));
    },
    cancel() {
      return Promise.reject(new Error('upstream cancellation failed'));
    }
  });
  const handler = createProviderWebhookHandler({
    gateway: { handle: async () => { gatewayCalls++; return { status: 202, body: { ok: true, code: 'candidate_queued_for_review' } }; } },
    maxBodyBytes: 5
  });
  const request = new Request('https://example.test/hook', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    duplex: 'half'
  });
  const response = await handler(request);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { ok: false, code: 'payload_too_large' });
  assert.equal(gatewayCalls, 0);
});

test('rejects malformed content length and invalid handler limits', async () => {
  assert.throws(() => createProviderWebhookHandler({ gateway: { handle() {} }, maxBodyBytes: 0 }), /maxBodyBytes/);
  const handler = createProviderWebhookHandler({ gateway: { handle: async () => ({ status: 200, body: { ok: true, code: 'accepted' } }) } });
  const request = new Request('https://example.test/hook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': 'invalid' },
    body: '{}'
  });
  const response = await handler(request);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, 'invalid_content_length');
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
  assert.deepEqual(await response.json(), { ok: false, code: 'gateway_unavailable' });
});

test('normalizes malformed gateway output and prevents internal detail leakage', async t => {
  const cases = [
    { status: 999, body: { ok: true, code: 'candidate_queued_for_review' } },
    { status: 204, body: { ok: true, code: 'candidate_queued_for_review' } },
    { status: 200, body: { ok: true, code: 'database_password_secret' } },
    { status: 200, body: { ok: 'yes', code: 'candidate_queued_for_review' } },
    null
  ];
  for (const [index, result] of cases.entries()) {
    await t.test('invalid gateway result ' + index, async () => {
      const handler = createProviderWebhookHandler({ gateway: { handle: async () => result } });
      const response = await handler(new Request('https://example.test/hook', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
      }));
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { ok: false, code: 'gateway_unavailable' });
    });
  }
});

test('does not report success for an unsuccessful gateway status', async () => {
  const handler = createProviderWebhookHandler({
    gateway: { handle: async () => ({ status: 503, body: { ok: true, code: 'persistence_failed' } }) }
  });
  const response = await handler(new Request('https://example.test/hook', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, code: 'persistence_failed' });
});


test('strips untrusted extra fields from an otherwise valid gateway response', async () => {
  const handler = createProviderWebhookHandler({
    gateway: { handle: async () => ({
      status: 202,
      body: { ok: true, code: 'candidate_queued_for_review', detail: 'private stack trace', token: 'secret' }
    }) }
  });
  const response = await handler(new Request('https://example.test/hook', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}'
  }));
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true, code: 'candidate_queued_for_review' });
});
