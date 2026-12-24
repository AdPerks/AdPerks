// Match the database NUMERIC(14,2) campaign budget limit and parse exact centavos.
const MAX_CAMPAIGN_BUDGET_CENTS = 99_999_999_999_999n;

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

  // Keep client validation aligned with PostgreSQL NUMERIC(14,2).
  if (totalCents > MAX_CAMPAIGN_BUDGET_CENTS) return null;

  // Round 40% to the nearest cent using integer arithmetic.
  const memberCents = (totalCents * 40n + 50n) / 100n;
  const platformCents = totalCents - memberCents;

  return {
    total: Number(totalCents) / 100,
    member: Number(memberCents) / 100,
    platform: Number(platformCents) / 100
  };
}
