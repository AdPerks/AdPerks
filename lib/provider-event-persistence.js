/**
 * Server-side Supabase RPC adapters for provider event ingestion.
 *
 * These adapters require a server-only Supabase client using the service role.
 * Never import them into browser bundles or expose its key to clients.
 */
function firstRow(data) {
  if (Array.isArray(data)) return data[0] ?? null;
  return data && typeof data === 'object' ? data : null;
}

function requireRpcClient(supabase) {
  if (!supabase || typeof supabase.rpc !== 'function') {
    throw new TypeError('A server-side Supabase client with rpc() is required');
  }
}

export function createProviderCampaignResolver({ supabase } = {}) {
  requireRpcClient(supabase);
  return async function resolveProviderCampaign({ providerName, placementRef, eventType } = {}) {
    const { data, error } = await supabase.rpc('resolve_provider_event_placement', {
      p_provider_name: providerName,
      p_placement_ref: placementRef,
      p_event_type: eventType
    });
    if (error) throw error;
    const row = firstRow(data);
    if (!row) return null;
    return {
      id: row.campaign_id,
      status: row.campaign_status,
      funded: row.funded === true,
      providerEligible: row.provider_eligible === true
    };
  };
}

export function createProviderEventPersistence({ supabase } = {}) {
  requireRpcClient(supabase);
  return async function persistProviderEventCandidate(candidate = {}) {
    if (!Number.isSafeInteger(candidate.occurredAt) || candidate.occurredAt < 0) {
      throw new TypeError('candidate.occurredAt must be a non-negative safe integer in milliseconds');
    }
    const occurredAt = new Date(candidate.occurredAt);
    if (!Number.isFinite(occurredAt.getTime())) {
      throw new TypeError('candidate.occurredAt is outside the supported date range');
    }

    const { data, error } = await supabase.rpc('persist_provider_event_candidate', {
      p_provider_name: candidate.providerName,
      p_provider_event_id: candidate.providerEventId,
      p_placement_ref: candidate.placementRef,
      p_event_type: candidate.eventType,
      p_occurred_at: occurredAt.toISOString(),
      p_verification_reference: candidate.verificationReference
    });
    if (error) throw error;
    const row = firstRow(data);
    if (!row || typeof row.outcome !== 'string') {
      throw new Error('Provider event persistence RPC returned an invalid result');
    }
    if (row.outcome === 'persisted') {
      return { persisted: true, campaignId: row.campaign_id, userId: row.user_id };
    }
    if (row.outcome === 'duplicate') {
      return { duplicate: true, campaignId: row.campaign_id, userId: row.user_id };
    }
    if (['provider_disabled', 'event_not_eligible', 'stale_or_future_event'].includes(row.outcome)) {
      return { rejected: true, code: row.outcome };
    }
    if (row.outcome === 'idempotency_conflict') {
      throw new Error('Provider event ID was reused with a different authenticated payload');
    }
    throw new Error('Provider event persistence RPC rejected the request');
  };
}
