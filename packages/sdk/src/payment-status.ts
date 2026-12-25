const PAID_STATUSES: ReadonlySet<string | undefined> = new Set([
  'paid',
  'paid_within_tolerance',
  'overpaid',
  'paid_late',
]);

/**
 * Whether the customer has paid the full amount, confirmed on chain. Late payments and overpayments
 * count. Always false for a payment without an amount: handle each `payment.confirmed` webhook there.
 */
export function isPaid(payment: { readonly amount_status?: string }): boolean {
  return PAID_STATUSES.has(payment.amount_status);
}
