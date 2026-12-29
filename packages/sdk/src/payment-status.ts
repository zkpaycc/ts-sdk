const PAID_STATUSES: ReadonlySet<string | undefined> = new Set([
  'paid',
  'paid_within_tolerance',
  'overpaid',
  'paid_late',
]);

/**
 * Also true when the payment came late, was too much, or is short within your tolerance. Always
 * false without an amount and for `per_customer`: handle each `payment.confirmed` webhook there.
 */
export function isPaid(payment: { readonly amount_status?: string }): boolean {
  return PAID_STATUSES.has(payment.amount_status);
}

/** Counts transfers that are not final yet, so never ship on it. */
export function isDetectedInFull(payment: {
  readonly kind?: string;
  readonly amount?: string | null;
  readonly amount_status?: string;
  readonly tolerance_bps?: number;
  readonly received?: { readonly confirmed?: string; readonly pending?: string };
}): boolean {
  if (isPaid(payment)) return true;
  if (payment.kind !== 'single' || payment.amount === null || payment.amount === undefined) {
    return false;
  }
  const asked = BigInt(payment.amount);
  const toleranceBps = BigInt(payment.tolerance_bps ?? 0);
  const lowest = asked - (asked * toleranceBps) / 10_000n;
  const confirmed = BigInt(payment.received?.confirmed ?? '0');
  const pending = BigInt(payment.received?.pending ?? '0');
  return confirmed + pending >= lowest;
}
