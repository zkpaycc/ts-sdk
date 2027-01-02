import { KNOWN_ADDRESS_FAMILIES, parseChainAddress } from '@zkpay/chains/addresses';
import { AddressError, type AnyFamilyAdapter } from '@zkpay/core';
import { assertOptions, type OptionNames } from '@zkpay/core/adapter-internal';
import { bytesEqual } from '@zkpay/core/bytes';
import type { RegistryClient } from '@zkpay/registry';
import { toAtomicAmount, type AmountInput } from '../amounts.js';
import type { PayerPayment } from '../api/types.js';
import { hasSymbol, unknownAssetError } from '../assets.js';
import { SdkConfigError, WebhookVerificationError } from '../errors.js';
import { resolveNetwork, type NetworkInput } from '../networks.js';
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

function buildParserMap(
  adapters?: readonly AnyFamilyAdapter[],
): ReadonlyMap<string, (text: string) => Uint8Array> {
  const parsers = new Map<string, (text: string) => Uint8Array>();
  for (const family of KNOWN_ADDRESS_FAMILIES) {
    parsers.set(family, (text) => {
      const parsed = parseChainAddress(family, text);
      if (parsed === undefined) throw new Error(`Missing parser for ${family}`);
      return parsed;
    });
  }
  for (const adapter of adapters ?? []) {
    parsers.set(adapter.family, (text) => adapter.parseAddress(text));
  }
  return parsers;
}

function parsesOnOtherFamily(
  address: string,
  ownFamily: string,
  parsers: ReadonlyMap<string, (text: string) => Uint8Array>,
): boolean {
  for (const [family, parse] of parsers) {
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

function assertDestination(
  payment: PayerPayment,
  expectedDestination: string,
  adapters?: readonly AnyFamilyAdapter[],
): void {
  if (expectedDestination === '') {
    throw new SdkConfigError('expected.destination cannot be empty');
  }
  const family = payment.network.slice(0, payment.network.indexOf(':'));
  const actualAddress = payment.destination.slice(payment.network.length + 1);
  const parsers = buildParserMap(adapters);
  const parse = parsers.get(family);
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
    if (err instanceof AddressError && parsesOnOtherFamily(expectedDestination, family, parsers)) {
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
  adapters?: readonly AnyFamilyAdapter[],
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
    assertDestination(payment, destination, adapters);
  }
}
