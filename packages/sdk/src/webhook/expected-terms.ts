import type { RegistryClient } from '@zkpay/registry';
import { toAtomicAmount, type AmountInput } from '../amounts.js';
import type { WebhookPayment } from '../api/types.js';
import { hasSymbol, unknownAssetError } from '../assets.js';
import { WebhookVerificationError } from '../errors.js';
import { resolveNetwork, type NetworkInput } from '../networks.js';
import { assertOptions, type OptionNames } from '../options.js';
import { isSameId } from '../payment-check.js';

/** What your own record says about the payment. A term you leave out is not checked. */
export interface VerifyWebhookExpectedTerms {
  /** In the asset's smallest unit, as you passed it to `createPayment`. */
  readonly amount?: AmountInput;
  readonly network?: NetworkInput;
  /** A symbol such as `'USDC'`, or a CAIP-19 id. */
  readonly asset?: string;
}

const EXPECTED_OPTIONS: OptionNames<VerifyWebhookExpectedTerms> = {
  amount: true,
  network: true,
  asset: true,
};

function isAsset(actual: string, expected: string, registry: RegistryClient): boolean {
  const listed = registry.getAsset(actual);
  if (listed === undefined) return isSameId(actual, expected);
  return hasSymbol(listed, expected) || registry.getAsset(expected) === listed;
}

function assertKnownAsset(
  { asset = '', network }: VerifyWebhookExpectedTerms,
  registry: RegistryClient,
): void {
  if (asset.includes('/')) return;
  const where = network === undefined ? undefined : resolveNetwork(registry, network);
  const isListed = registry
    .getSnapshot()
    .assets.some(
      (listed) => hasSymbol(listed, asset) && (where === undefined || listed.network === where.caip2),
    );
  if (!isListed) throw unknownAssetError(asset, registry, where);
}

function assertTerm(name: string, isMatch: boolean): void {
  if (isMatch) return;
  throw new WebhookVerificationError(
    'terms_mismatch',
    `The payment's ${name} is not the one in expected`,
  );
}

/** Compares a payment with the merchant's own record of it. An unknown name in there throws. */
export function assertExpectedTerms(
  payment: WebhookPayment,
  expected: VerifyWebhookExpectedTerms,
  registry: RegistryClient,
): void {
  assertOptions('expected', expected, EXPECTED_OPTIONS);
  const { network, asset, amount } = expected;
  if (network !== undefined) {
    assertTerm('network', payment.network === resolveNetwork(registry, network).caip2);
  }
  if (asset !== undefined) {
    assertKnownAsset(expected, registry);
    assertTerm('asset', isAsset(payment.asset, asset, registry));
  }
  if (amount !== undefined) {
    assertTerm('amount', payment.amount === toAtomicAmount(amount).toString());
  }
}
