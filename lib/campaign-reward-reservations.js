// Reconcile campaign reward reservations using exact centavo arithmetic.
const MAX_ENTRY_CENTS = 99_999_999_999_999n;
const MAX_SAFE_TOTAL_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const ACTIVE_RESERVATION_STATUSES = new Set(['pending', 'available', 'paid', 'reversed']);

function toCents(value, allowZero = false) {
  const input = typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string' ? value.trim() : '';
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return (allowZero ? cents >= 0n : cents > 0n) && cents <= MAX_ENTRY_CENTS ? cents : null;
}

export function reconcileCampaignReservations(rows, memberPool) {
  const pool = toCents(memberPool, true);
  const issues = [];
  let credits = 0n;
  let reversals = 0n;

  if (pool === null) issues.push('invalid_member_pool');
  if (!Array.isArray(rows)) issues.push('invalid_ledger_rows');

  for (const [index, row] of (Array.isArray(rows) ? rows : []).entries()) {
    if (!row || !ACTIVE_RESERVATION_STATUSES.has(row.status) ||
        !['credit', 'reversal', 'debit'].includes(row.entry_type)) {
      issues.push('invalid_entry:' + index);
      continue;
    }
    const cents = toCents(row.amount);
    if (cents === null) {
      issues.push('invalid_amount:' + index);
      continue;
    }
    if (row.status === 'reversed') continue;
    if (row.entry_type === 'credit') credits += cents;
    if (row.entry_type === 'reversal') reversals += cents;
  }

  const reserved = credits - reversals;
  if (reserved < 0n) issues.push('negative_reserved_amount');
  if (reserved > MAX_SAFE_TOTAL_CENTS) issues.push('unsafe_reserved_total');
  if (pool !== null && reserved > pool) issues.push('reservation_exceeds_member_pool');

  const valid = issues.length === 0;
  return {
    valid,
    issues,
    reserved: valid ? Number(reserved) / 100 : null,
    remaining: valid ? Number(pool - reserved) / 100 : null
  };
}


/**
 * Reconcile a set of campaigns independently, then aggregate only if every
 * campaign and every ledger row can be accounted for without ambiguity.
 */
export function reconcileCampaignReservationPortfolio(campaigns, ledgerRows) {
  const issues = [];
  const results = {};
  if (!Array.isArray(campaigns) || campaigns.length === 0) {
    return { valid: false, issues: ['invalid_campaigns'], campaigns: {}, totalReserved: null, totalRemaining: null };
  }
  if (!Array.isArray(ledgerRows)) {
    return { valid: false, issues: ['invalid_ledger_rows'], campaigns: {}, totalReserved: null, totalRemaining: null };
  }

  const ids = campaigns.map(campaign => campaign?.id);
  const seen = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || id.length === 0) issues.push('invalid_campaign_id');
    else if (seen.has(id)) issues.push('duplicate_campaign_id:' + id);
    else seen.add(id);
  }
  if (issues.length) {
    return { valid: false, issues, campaigns: {}, totalReserved: null, totalRemaining: null };
  }

  const rowsByCampaign = new Map(ids.map(id => [id, []]));
  for (const [index, row] of ledgerRows.entries()) {
    if (!row || !rowsByCampaign.has(row.campaign_id)) {
      issues.push('orphan_ledger_row:' + index);
      continue;
    }
    const campaign = campaigns.find(item => item.id === row.campaign_id);
    if (campaign.currency && row.currency !== campaign.currency) {
      issues.push('currency_mismatch:' + row.campaign_id + ':' + index);
      continue;
    }
    rowsByCampaign.get(row.campaign_id).push(row);
  }

  let totalReservedCents = 0n;
  let totalRemainingCents = 0n;
  for (const campaign of campaigns) {
    const result = reconcileCampaignReservations(
      rowsByCampaign.get(campaign.id),
      campaign.memberPool
    );
    results[campaign.id] = result;
    for (const issue of result.issues) issues.push(campaign.id + ':' + issue);
    if (result.valid) {
      totalReservedCents += BigInt(Math.round(result.reserved * 100));
      totalRemainingCents += BigInt(Math.round(result.remaining * 100));
    }
  }

  const valid = issues.length === 0;
  return {
    valid,
    issues,
    campaigns: results,
    totalReserved: valid ? Number(totalReservedCents) / 100 : null,
    totalRemaining: valid ? Number(totalRemainingCents) / 100 : null
  };
}
