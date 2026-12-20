/**
 * Module-private runtime registry for `VerifiedAnchor` objects issued by `issueVerifiedAnchor`.
 * Never exported from `@zkpay/core`'s package `exports` map.
 *
 * This prevents accidental misuse (hand-constructed plain objects passed to `deriveDeposit`);
 * it is not a cryptographic security boundary.
 */
const issuedVerifiedAnchors = new WeakSet<object>();

export function registerVerifiedAnchor(anchor: object): void {
  issuedVerifiedAnchors.add(anchor);
}

export function hasVerifiedAnchorBrand(value: unknown): boolean {
  return typeof value === 'object' && value !== null && issuedVerifiedAnchors.has(value);
}
