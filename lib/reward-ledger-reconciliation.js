// Reconcile ledger balances with exact centavo arithmetic before displaying them.
const MAX_ENTRY_CENTS = 99_999_999_999_999n;
const MAX_SAFE_TOTAL_CENTS = BigInt(Number.MAX_SAFE_INTEGER);
const LEDGER_STATUSES = new Set(['pending', 'available', 'paid', 'reversed']);
const LEDGER_TYPES = new Set(['credit', 'debit', 'reversal']);

function amountToCents(value) {
  const input = typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string' ? value.trim() : '';
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0') || '0');
  return cents > 0n && cents <= MAX_ENTRY_CENTS ? cents : null;
}

export function summarizeRewardLedger(rows) {
  const totals = { availableCredit: 0n, availableDebit: 0n, pendingCredit: 0n, pendingDebit: 0n, paidCredit: 0n, paidDebit: 0n, reversed: 0n };
  const issues = [];
  const seenViewIds = new Set();

  for (const [index, row] of (Array.isArray(rows) ? rows : []).entries()) {
    if (!row || !LEDGER_STATUSES.has(row.status) || !LEDGER_TYPES.has(row.entry_type)) {
      issues.push('invalid_entry:' + index);
      continue;
    }
    const cents = amountToCents(row.amount);
    if (cents === null) {
      issues.push('invalid_amount:' + index);
      continue;
    }
    if (row.view_id !== null && row.view_id !== undefined) {
      if (seenViewIds.has(row.view_id)) issues.push('duplicate_view:' + row.view_id);
      seenViewIds.add(row.view_id);
    }

    if (row.status === 'available' && row.entry_type === 'credit') totals.availableCredit += cents;
    if (row.status === 'available' && (row.entry_type === 'debit' || row.entry_type === 'reversal')) totals.availableDebit += cents;
    if (row.status === 'pending' && row.entry_type === 'credit') totals.pendingCredit += cents;
    if (row.status === 'pending' && (row.entry_type === 'debit' || row.entry_type === 'reversal')) totals.pendingDebit += cents;
    if (row.status === 'paid' && row.entry_type === 'credit') totals.paidCredit += cents;
    if (row.status === 'paid' && (row.entry_type === 'debit' || row.entry_type === 'reversal')) totals.paidDebit += cents;
    if (row.status === 'reversed' || row.entry_type === 'reversal') totals.reversed += cents;
  }

  const available = totals.availableCredit - totals.availableDebit;
  const pending = totals.pendingCredit - totals.pendingDebit;
  const paid = totals.paidCredit - totals.paidDebit;
  if (available < 0n) issues.push('negative_available_balance');
  if (pending < 0n) issues.push('negative_pending_balance');
  if (paid < 0n) issues.push('negative_paid_balance');
  if (Object.values(totals).some(value => value > MAX_SAFE_TOTAL_CENTS) ||
      available > MAX_SAFE_TOTAL_CENTS || pending > MAX_SAFE_TOTAL_CENTS || paid > MAX_SAFE_TOTAL_CENTS) {
    issues.push('unsafe_total');
  }

  const valid = issues.length === 0;
  const asAmount = cents => Number(cents) / 100;
  return {
    valid,
    issues,
    available: valid ? asAmount(available) : null,
    pending: valid ? asAmount(pending) : null,
    paid: valid ? asAmount(paid) : null,
    reversed: valid ? asAmount(totals.reversed) : null
  };
}
