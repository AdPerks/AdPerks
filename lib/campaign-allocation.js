// Split PHP campaign budgets in integer centavos to avoid floating-point drift.
export function splitCampaignBudget(value) {
  const budget = Number(value);
  if (!Number.isFinite(budget) || budget < 0) return null;

  const totalCents = Math.round(budget * 100);
  if (!Number.isSafeInteger(totalCents)) return null;

  const memberCents = Math.round(totalCents * 0.4);
  const platformCents = totalCents - memberCents;

  return {
    total: totalCents / 100,
    member: memberCents / 100,
    platform: platformCents / 100
  };
}
