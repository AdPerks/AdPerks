/**
 * Provider-agnostic, fail-closed event ingestion boundary.
 *
 * This module deliberately contains no provider signature algorithm, credentials,
 * database client, or reward-writing path. A provider adapter must inject the
 * documented verifier/parser and server-side campaign resolver.
 */
const DEFAULT_MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_MAX_EVENT_AGE_MS = 5 * 60 * 1000;
const DEFAULT_FUTURE_SKEW_MS = 60 * 1000;
const MAX_EVENT_ID_LENGTH = 256;
const MAX_PLACEMENT_REF_LENGTH = 512;
const MAX_EVENT_TYPE_LENGTH = 64;
const MAX_PROVIDER_NAME_LENGTH = 64;

function response(status, code) {
  return Object.freeze({ status, body: Object.freeze({ ok: status >= 200 && status < 300, code }) });
}

function asBytes(rawBody) {
  if (rawBody instanceof Uint8Array) return rawBody;
  if (typeof rawBody === 'string') return new TextEncoder().encode(rawBody);
  return null;
}

function isBoundedCanonicalString(value, maxLength) {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value;
}

export function createProviderEventGateway({
  providerName,
  verifySignature,
  parseEvent,
  resolveCampaign,
  persistCandidateEvent,
  now = () => Date.now(),
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  maxEventAgeMs = DEFAULT_MAX_EVENT_AGE_MS,
  futureSkewMs = DEFAULT_FUTURE_SKEW_MS
} = {}) {
  if (!isBoundedCanonicalString(providerName, MAX_PROVIDER_NAME_LENGTH)) {
    throw new TypeError('providerName must be a non-empty canonical string of at most 64 characters');
}
  for (const [name, fn] of Object.entries({ verifySignature, parseEvent, resolveCampaign, persistCandidateEvent })) {
    if (typeof fn !== 'function') throw new TypeError(name + ' must be a function');
  }
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) throw new TypeError('maxBodyBytes must be a positive safe integer');
  if (!Number.isSafeInteger(maxEventAgeMs) || maxEventAgeMs < 0) {
    throw new TypeError('maxEventAgeMs must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(futureSkewMs) || futureSkewMs < 0) {
    throw new TypeError('futureSkewMs must be a non-negative safe integer');
  }

  return Object.freeze({
    async handle({ method = 'POST', contentType = '', headers = {}, rawBody } = {}) {
      if (method !== 'POST') return response(405, 'method_not_allowed');
      if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) return response(415, 'unsupported_media_type');

      const bytes = asBytes(rawBody);
      if (!bytes || bytes.byteLength === 0) return response(400, 'empty_or_invalid_body');
      if (bytes.byteLength > maxBodyBytes) return response(413, 'payload_too_large');

      let authenticated = false;
      try {
        // The exact original bytes are passed to the provider-specific verifier.
        authenticated = await verifySignature({ rawBody: bytes, headers });
      } catch {
        return response(401, 'invalid_signature');
      }
      if (authenticated !== true) return response(401, 'invalid_signature');

      let event;
      try {
        event = await parseEvent({ rawBody: bytes, headers });
      } catch {
        return response(400, 'invalid_event');
      }
      if (!event || typeof event !== 'object' ||
          !isBoundedCanonicalString(event.eventId, MAX_EVENT_ID_LENGTH) ||
          !isBoundedCanonicalString(event.placementRef, MAX_PLACEMENT_REF_LENGTH) ||
          !isBoundedCanonicalString(event.eventType, MAX_EVENT_TYPE_LENGTH) ||
          (!Number.isSafeInteger(event.occurredAt) || event.occurredAt < 0)) {
        return response(400, 'invalid_event');
      }

      let currentTime;
      try {
        currentTime = now();
      } catch {
        return response(503, 'clock_unavailable');
      }
      if (!Number.isSafeInteger(currentTime) || currentTime < 0) return response(503, 'clock_unavailable');
      if (event.occurredAt - currentTime > futureSkewMs ||
          currentTime - event.occurredAt > maxEventAgeMs) {
        return response(400, 'stale_or_future_event');
      }

      let campaign;
      try {
        campaign = await resolveCampaign({
          providerName,
          placementRef: event.placementRef,
          eventType: event.eventType
        });
      } catch {
        return response(503, 'campaign_lookup_failed');
      }
      if (!campaign || campaign.status !== 'active' || campaign.funded !== true ||
          campaign.providerEligible !== true || typeof campaign.id !== 'string' || !campaign.id) {
        return response(202, 'event_not_eligible');
      }

      const candidate = Object.freeze({
        providerName,
        providerEventId: event.eventId,
        placementRef: event.placementRef,
        campaignId: campaign.id,
        eventType: event.eventType,
        occurredAt: event.occurredAt,
        verificationSource: 'server_provider_signature',
        verificationReference: String(event.eventId)
      });

      try {
        const result = await persistCandidateEvent(candidate);
        if (result?.duplicate === true) return response(200, 'duplicate_acknowledged');
        if (result?.rejected === true) return response(202, 'event_not_eligible');
        if (result?.persisted !== true) return response(503, 'persistence_failed');
        return response(202, 'candidate_queued_for_review');
      } catch {
        return response(503, 'persistence_failed');
      }
    }
  });
}
