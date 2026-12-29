const PAID_STATUSES: ReadonlySet<string | undefined> = new Set([
  'paid',
  'paid_within_tolerance',
  'overpaid',
  'paid_late',
]);

/**
 * Whether the customer has paid, confirmed on chain. Late payments and overpayments count, and so does
 * a payment that is short by no more than your tolerance (`paid_within_tolerance`).
 *
 * Always false for a payment that can be paid many times: one without an amount, or of kind
 * `per_customer`. Handle each `payment.confirmed` webhook there.
 */
export function isPaid(payment: { readonly amount_status?: string }): boolean {
  return PAID_STATUSES.has(payment.amount_status);
}

/**
 * Whether a single payment has been detected in full on chain (confirmed + pending meets the
 * asked amount minus tolerance), even before finality. Never fulfills orders on its own; use for
 * UX status and Fast Return only.
 */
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
