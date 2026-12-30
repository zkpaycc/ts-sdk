import { AddressError } from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import type { RegistryClient } from '@zkpay/registry';
import { ADDRESS_PARSERS, addressParseOf } from '../address-format.js';
import { toAtomicAmount, type AmountInput } from '../amounts.js';
import type { PayerPayment } from '../api/types.js';
import { hasSymbol, unknownAssetError } from '../assets.js';
import { SdkConfigError, WebhookVerificationError } from '../errors.js';
import { resolveNetwork, type NetworkInput } from '../networks.js';
import { assertOptions, type OptionNames } from '../options.js';
import { isSameId } from '../payment-check.js';

/** A term you leave out is not checked. */
export interface VerifyWebhookExpectedTerms {
  /** In the asset's smallest unit. */
  readonly amount?: AmountInput;
  readonly network?: NetworkInput;
  readonly asset?: string;
  readonly destination?: string;
}

const EXPECTED_OPTIONS: OptionNames<VerifyWebhookExpectedTerms> = {
  amount: true,
  network: true,
  asset: true,
  destination: true,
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

function parsesOnOtherFamily(address: string, ownFamily: string): boolean {
  for (const [family, parse] of ADDRESS_PARSERS) {
    if (family === ownFamily) continue;
    try {
      parse(address);
      return true;
    } catch (err: unknown) {
      if (!(err instanceof AddressError)) throw err;
    }
  }
  return false;
}

function assertDestination(payment: PayerPayment, expectedDestination: string): void {
  if (expectedDestination === '') {
    throw new SdkConfigError('expected.destination cannot be empty');
  }
  const family = payment.network.slice(0, payment.network.indexOf(':'));
  const actualAddress = payment.destination.slice(payment.network.length + 1);
  const parse = addressParseOf(family);
  if (parse === undefined) {
    throw new WebhookVerificationError(
      'body_mismatch',
      `This version of @zkpay/sdk cannot check payments on ${family}. Update it to the latest version.`,
    );
  }
  let expectedBytes: Uint8Array;
  try {
    expectedBytes = parse(expectedDestination);
  } catch (err: unknown) {
    if (err instanceof AddressError && parsesOnOtherFamily(expectedDestination, family)) {
      assertTerm('destination', false);
    }
    throw err;
  }
  assertTerm('destination', bytesEqual(expectedBytes, parse(actualAddress)));
}

export function assertExpectedTerms(
  payment: PayerPayment,
  expected: VerifyWebhookExpectedTerms,
  registry: RegistryClient,
): void {
  assertOptions('expected', expected, EXPECTED_OPTIONS);
  const { network, asset, amount, destination } = expected;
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
  if (destination !== undefined) {
    assertDestination(payment, destination);
  }
}
