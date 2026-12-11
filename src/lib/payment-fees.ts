const MAX_FEE_PERCENT = 99.99;

function normalizeFeePercent(feePercent: number): number {
  if (!Number.isFinite(feePercent)) return 0;
  return Math.min(Math.max(feePercent, 0), MAX_FEE_PERCENT);
}

function normalizeFeeFixed(feeFixed: number): number {
  if (!Number.isFinite(feeFixed)) return 0;
  return Math.max(feeFixed, 0);
}

/**
 * Calculate the amount a donor must pay so the organization receives the full
 * donation after the processor deducts its percentage and fixed fees.
 */
export function calculateFeeInclusiveTotal(
  amount: number,
  feePercent: number,
  feeFixed: number
): number {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const rate = normalizeFeePercent(feePercent) / 100;
  const amountCents = Math.round(safeAmount * 100);
  const fixedCents = Math.round(normalizeFeeFixed(feeFixed) * 100);

  return Math.ceil((amountCents + fixedCents) / (1 - rate)) / 100;
}

/**
 * The portion of the grossed-up total that covers processing fees.
 */
export function calculateFeeAmount(
  amount: number,
  feePercent: number,
  feeFixed: number
): number {
  const total = calculateFeeInclusiveTotal(amount, feePercent, feeFixed);
  return Math.round((total - amount) * 100) / 100;
}
