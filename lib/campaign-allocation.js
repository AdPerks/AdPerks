// Parse PHP campaign budgets as exact centavos; reject ambiguous precision.
export function splitCampaignBudget(value) {
  const input = typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string'
      ? value.trim()
      : '';

  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input);
  if (!match) return null;

  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] || '').padEnd(2, '0') || '0');
  const totalCents = (whole * 100n) + fraction;

  if (totalCents > BigInt(Number.MAX_SAFE_INTEGER)) return null;

  // Round 40% to the nearest cent using integer arithmetic.
  const memberCents = (totalCents * 40n + 50n) / 100n;
  const platformCents = totalCents - memberCents;

  return {
    total: Number(totalCents) / 100,
    member: Number(memberCents) / 100,
    platform: Number(platformCents) / 100
  };
}
