/**
 * Web-standard Request/Response adapter for the provider event gateway.
 *
 * Deploy this behind a provider-specific signature adapter. It deliberately
 * does not authenticate providers itself, access a database, or award rewards.
 */
const SAFE_RESPONSE_CODES = new Set([
  'invalid_request', 'invalid_content_length', 'body_read_failed',
  'payload_too_large', 'method_not_allowed', 'unsupported_media_type',
  'empty_or_invalid_body', 'invalid_signature', 'invalid_event',
  'stale_or_future_event', 'clock_unavailable', 'campaign_lookup_failed',
  'event_not_eligible', 'persistence_failed', 'duplicate_acknowledged',
  'candidate_queued_for_review', 'gateway_unavailable'
]);

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    }
  });
}

async function readBoundedBody(request, maxBodyBytes) {
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    if (!/^\d+$/.test(declaredLength)) return { error: 'invalid_content_length', status: 400 };
    if (Number(declaredLength) > maxBodyBytes) return { error: 'payload_too_large', status: 413 };
  }

  if (!request.body) return { bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array)) {
        await reader.cancel('invalid_body_chunk');
        return { error: 'body_read_failed', status: 400 };
      }
      total += value.byteLength;
      if (total > maxBodyBytes) {
        // Cancellation is best-effort: a failing source cancel hook must not
        // downgrade a confirmed size-limit violation to a generic read error.
        try { await reader.cancel('payload_too_large'); } catch { /* Preserve the 413 result. */ }
        return { error: 'payload_too_large', status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { error: 'body_read_failed', status: 400 };
  } finally {
    try { reader.releaseLock(); } catch { /* A cancelled stream may already be released. */ }
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

export function createProviderWebhookHandler({ gateway, maxBodyBytes = 64 * 1024 } = {}) {
  if (!gateway || typeof gateway.handle !== 'function') {
    throw new TypeError('gateway.handle must be a function');
  }
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new TypeError('maxBodyBytes must be a positive safe integer');
  }

  return async function handleProviderWebhook(request) {
    if (!request || typeof request.method !== 'string' ||
        !request.headers || typeof request.headers.get !== 'function' ||
        !request.body && typeof request.arrayBuffer !== 'function') {
      return jsonResponse(400, { ok: false, code: 'invalid_request' });
    }

    const read = await readBoundedBody(request, maxBodyBytes);
    if (read.error) return jsonResponse(read.status, { ok: false, code: read.error });

    let result;
    try {
      result = await gateway.handle({
        method: request.method,
        contentType: request.headers.get('content-type') || '',
        headers: request.headers,
        rawBody: read.bytes
      });
    } catch {
      result = null;
    }

    // Treat the gateway result as an internal boundary too: never let an
    // invalid HTTP status throw, or leak arbitrary provider/database details.
    const validStatus = Number.isInteger(result?.status) &&
      result.status >= 200 && result.status <= 599 && ![204, 205, 304].includes(result.status);
    const validBody = result?.body && typeof result.body === 'object' &&
      typeof result.body.ok === 'boolean' &&
      typeof result.body.code === 'string' &&
      SAFE_RESPONSE_CODES.has(result.body.code);
    if (!validStatus || !validBody) {
      return jsonResponse(503, { ok: false, code: 'gateway_unavailable' });
    }

    return jsonResponse(result.status, {
      ok: result.status >= 200 && result.status < 300 && result.body.ok,
      code: result.body.code
    });
  };
}
