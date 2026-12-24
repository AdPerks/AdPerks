/**
 * Standard Webhooks-compatible HMAC-SHA256 verifier.
 *
 * This authenticates only providers that explicitly implement the Standard
 * Webhooks signing format. It does not select a provider, parse provider events,
 * map campaigns, or write rewards. Keep the whsec_ secret server-side.
 */
const DEFAULT_TOLERANCE_SECONDS = 300;
const MAX_SECRET_LENGTH = 96;
const MAX_HEADER_LENGTH = 4096;

function readHeader(headers, name) {
  if (headers && typeof headers.get === 'function') return headers.get(name);
  if (!headers || typeof headers !== 'object') return null;
  const key = Object.keys(headers).find(candidate => candidate.toLowerCase() === name);
  const value = key ? headers[key] : null;
  return typeof value === 'string' ? value : null;
}

function decodeBase64(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 === 1) {
    throw new TypeError('Webhook secret or signature is not valid base64');
  }
  const binary = atob(value);
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  const canonical = btoa(String.fromCharCode(...bytes));
  if (canonical !== value) throw new TypeError('Webhook secret or signature is not canonical base64');
  return bytes;
}

function decodeSecret(secret) {
  if (typeof secret !== 'string' || secret.length > MAX_SECRET_LENGTH || !secret.startsWith('whsec_')) {
    throw new TypeError('secret must be a Standard Webhooks whsec_ base64 secret');
  }
  const bytes = decodeBase64(secret.slice(6));
  if (bytes.byteLength < 24 || bytes.byteLength > 64) throw new TypeError('Webhook secret must contain between 24 and 64 bytes');
  return bytes;
}

export function createStandardWebhookVerifier({
  secret,
  now = () => Date.now(),
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  subtle = globalThis.crypto?.subtle
} = {}) {
  const secretBytes = decodeSecret(secret);
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  if (!Number.isSafeInteger(toleranceSeconds) || toleranceSeconds < 0 || toleranceSeconds > 3600) {
    throw new TypeError('toleranceSeconds must be a safe integer from 0 to 3600');
  }
  if (!subtle || typeof subtle.importKey !== 'function' || typeof subtle.verify !== 'function') {
    throw new TypeError('Web Crypto SubtleCrypto is required');
  }

  const keyPromise = subtle.importKey(
    'raw',
    secretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );

  return async function verifyStandardWebhook({ rawBody, headers } = {}) {
    if (!(rawBody instanceof Uint8Array) || rawBody.byteLength === 0) return false;

    const id = readHeader(headers, 'webhook-id');
    const timestamp = readHeader(headers, 'webhook-timestamp');
    const signatures = readHeader(headers, 'webhook-signature');
    if (!id || id.length > 256 || /[\r\n]/.test(id) ||
        !timestamp || !/^\d{1,12}$/.test(timestamp) ||
        !signatures || signatures.length > MAX_HEADER_LENGTH) return false;

    const timestampSeconds = Number(timestamp);
    let currentMilliseconds;
    try {
      currentMilliseconds = now();
    } catch {
      return false;
    }
    if (!Number.isSafeInteger(timestampSeconds) || !Number.isSafeInteger(currentMilliseconds) ||
        currentMilliseconds < 0) return false;
    const currentSeconds = Math.floor(currentMilliseconds / 1000);
    if (Math.abs(currentSeconds - timestampSeconds) > toleranceSeconds) return false;

    const signedText = new TextEncoder().encode(id + '.' + timestamp + '.');
    const signedPayload = new Uint8Array(signedText.byteLength + rawBody.byteLength);
    signedPayload.set(signedText, 0);
    signedPayload.set(rawBody, signedText.byteLength);

    const candidates = signatures.trim().split(/\s+/);
    if (!candidates.length || candidates.length > 8) return false;
    const signatureBytes = [];
    try {
      for (const candidate of candidates) {
        if (!candidate.startsWith('v1,')) continue;
        signatureBytes.push(decodeBase64(candidate.slice(3)));
      }
    } catch {
      return false;
    }
    if (!signatureBytes.length) return false;

    try {
      const key = await keyPromise;
      for (const signature of signatureBytes) {
        if (signature.byteLength !== 32) continue;
        if (await subtle.verify('HMAC', key, signature, signedPayload)) return true;
      }
    } catch {
      return false;
    }
    return false;
  };
}
