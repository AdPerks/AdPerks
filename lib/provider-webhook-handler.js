/**
 * Web-standard Request/Response adapter for the provider event gateway.
 *
 * Deploy this behind a provider-specific signature adapter. It deliberately
 * does not authenticate providers itself, access a database, or award rewards.
 */
export function createProviderWebhookHandler({ gateway } = {}) {
  if (!gateway || typeof gateway.handle !== 'function') {
    throw new TypeError('gateway.handle must be a function');
  }

  return async function handleProviderWebhook(request) {
    if (!request || typeof request.method !== 'string' ||
        !request.headers || typeof request.headers.get !== 'function' ||
        typeof request.arrayBuffer !== 'function') {
      return new Response(JSON.stringify({ ok: false, code: 'invalid_request' }), {
        status: 400,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        }
      });
    }

    let rawBody;
    try {
      rawBody = new Uint8Array(await request.arrayBuffer());
    } catch {
      return new Response(JSON.stringify({ ok: false, code: 'body_read_failed' }), {
        status: 400,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        }
      });
    }

    let result;
    try {
      result = await gateway.handle({
        method: request.method,
        contentType: request.headers.get('content-type') || '',
        headers: request.headers,
        rawBody
      });
    } catch {
      result = { status: 503, body: { ok: false, code: 'gateway_unavailable' } };
    }

    const status = Number.isInteger(result?.status) ? result.status : 503;
    const body = result?.body && typeof result.body === 'object'
      ? result.body
      : { ok: false, code: 'gateway_unavailable' };

    return new Response(JSON.stringify(body), {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      }
    });
  };
}
