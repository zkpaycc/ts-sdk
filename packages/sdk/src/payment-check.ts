import {
  digest,
  digestHex,
  paymentRef,
  toCaip19,
  toCaip2,
  type DecodedId,
} from '@zkpay/core';
import type { RegistryClient } from '@zkpay/registry';

type FixedField =
  | 'digest'
  | 'ref'
  | 'scheme'
  | 'network'
  | 'anchor'
  | 'destination'
  | 'asset'
  | 'amount'
  | 'deposit_address';

export type CheckedPayment = Readonly<Record<FixedField | 'kind' | 'quote_expiry', unknown>>;

export interface IdSpelling {
  readonly family: string;
  readonly registry: RegistryClient;
  readonly formatAddress: (address: Uint8Array) => string;
  /** Not compared when it is left out. */
  readonly depositAddress?: string;
}

function* fixedFields(
  { fields, terms, payload }: DecodedId,
  { family, registry, formatAddress, depositAddress }: IdSpelling,
): Generator<readonly [FixedField, string | null | undefined]> {
  const { networkRef } = fields;
  const network =
    registry.getNetworkByRef(family, networkRef)?.caip2 ?? toCaip2(fields.family, networkRef);
  yield ['digest', digestHex(payload)];
  yield ['ref', paymentRef(digest(payload))];
  yield ['scheme', `${family}/${String(fields.scheme)}`];
  yield ['network', network];
  yield ['anchor', `${String(network)}:${formatAddress(fields.anchor)}`];
  yield ['destination', `${String(network)}:${formatAddress(fields.destination)}`];
  yield [
    'asset',
    toCaip19(fields.family, networkRef, terms.asset, registry.getSuiNetworkRefMap()),
  ];
  yield ['amount', terms.amount?.toString() ?? null];
  if (depositAddress !== undefined) yield ['deposit_address', depositAddress];
}

/** EVM addresses, also in a CAIP id, can lack the capitals of the checksum. */
export function isSameId(actual: unknown, expected: string | null): boolean {
  if (typeof actual !== 'string' || expected === null) return actual === expected;
  const isHex = expected.startsWith('0x') || expected.startsWith('eip155:');
  return isHex ? actual.toLowerCase() === expected.toLowerCase() : actual === expected;
}

export function isSameTime(actual: unknown, seconds: bigint | number | undefined): boolean {
  if (seconds === undefined) return actual === null;
  return typeof actual === 'string' && Date.parse(actual) === Number(seconds) * 1000;
}

export function findMismatch(
  payment: CheckedPayment,
  id: DecodedId,
  spelling: IdSpelling,
): string | undefined {
  for (const [field, expected] of fixedFields(id, spelling)) {
    if (expected === undefined || !isSameId(payment[field], expected)) return field;
  }
  if (!isSameTime(payment.quote_expiry, id.terms.quoteExpiry)) return 'quote_expiry';
  const isPaidOnce = payment.kind === 'single';
  return isPaidOnce && id.terms.amount === undefined ? 'kind' : undefined;
}
