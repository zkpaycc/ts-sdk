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
 * Always false for a payment that can be paid many times: one without an amount, or of kind `reusable`
 * or `per_customer`. Handle each `payment.confirmed` webhook there.
 */
export function isPaid(payment: { readonly amount_status?: string }): boolean {
  return PAID_STATUSES.has(payment.amount_status);
}
