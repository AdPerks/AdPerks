// Reconcile campaign reward reservations using exact centavo arithmetic.
const MAX_ENTRY_CENTS = 99_999_999_999_999n;
const MAX_SAFE_TOTAL_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const ACTIVE_RESERVATION_STATUSES = new Set(['pending', 'available', 'paid', 'reversed']);

function toCents(value) {
  const input = typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string' ? value.trim() : '';
  const match = /^(\\d+)(?:\\.(\\d{1,2}))?$/.exec(input);
  if (!match) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return cents > 0n && cents <= MAX_ENTRY_CENTS ? cents : null;
}

export function reconcileCampaignReservations(rows, memberPool) {
  const pool = toCents(memberPool);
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
