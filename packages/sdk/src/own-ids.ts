import {
  IdError,
  UnsupportedSchemeError,
  decodeId,
  familyNameByCode,
  type AnyFamilyAdapter,
  type DecodedId,
  type VerifiedAnchor,
} from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import type { Network } from '@zkpay/registry';
import { anchorOfPayment } from './anchors.js';
import { DestinationMismatchError, SdkConfigError } from './errors.js';
import type { Merchant } from './merchant.js';
import { findMismatch, type CheckedPayment } from './payment-check.js';

export interface VerifiedPaymentId {
  readonly decoded: DecodedId;
  readonly adapter: AnyFamilyAdapter;
  readonly network: Network;
  readonly anchor: VerifiedAnchor;
}

function decode(id: string): DecodedId {
  try {
    return decodeId(id);
  } catch (err: unknown) {
    if (!(err instanceof IdError)) throw err;
    throw new DestinationMismatchError('id', `This is not a payment id: ${err.message}`);
  }
}

function findAnchor(
  { chains, anchorOverrides }: Merchant,
  network: Network,
  adapter: AnyFamilyAdapter,
  scheme: number,
  expectedAnchor: Uint8Array,
): VerifiedAnchor | undefined {
  const override = anchorOverrides.get(network.caip2);
  if (override !== undefined) return override.scheme === scheme ? override : undefined;
  if (!adapter.schemes.includes(scheme)) throw new UnsupportedSchemeError(adapter.family, scheme);
  return anchorOfPayment(chains, network, adapter, scheme, expectedAnchor);
}

export function verifyPaymentId(id: string, merchant: Merchant): VerifiedPaymentId {
  const decoded = decode(id);
  const { family, scheme, networkRef } = decoded.fields;
  const { registry, adapters } = merchant.chains;
  const adapter = adapters.getByCode(family);
  if (adapter === undefined) {
    const name = familyNameByCode(family) ?? `the unknown family ${String(family)}`;
    throw new DestinationMismatchError('family', `This version of @zkpay/sdk does not support ${name}`);
  }
  const network = registry.getNetworkByRef(adapter.family, networkRef);
  if (network === undefined) {
    throw new DestinationMismatchError('network', 'The payment is on a network zkpay does not list');
  }
  const anchor = findAnchor(merchant, network, adapter, scheme, decoded.fields.anchor);
  if (anchor === undefined || !bytesEqual(anchor.anchor, decoded.fields.anchor)) {
    throw new DestinationMismatchError(
      'anchor',
      `The payment does not go through the zkpay contract on ${network.name}`,
    );
  }
  return { decoded, adapter, network, anchor };
}

export function assertOwnId(
  id: string,
  expectedDestination: string,
  merchant: Merchant,
): DecodedId {
  const { decoded, adapter } = verifyPaymentId(id, merchant);
  if (typeof expectedDestination !== 'string' || expectedDestination.trim() === '') {
    throw new SdkConfigError('assertOwnId requires a non-empty expectedDestination');
  }
  const expected = adapter.parseAddress(expectedDestination);
  if (!bytesEqual(expected, decoded.fields.destination)) {
    throw new DestinationMismatchError(
      'destination',
      'The payment does not pay the expected destination',
    );
  }
  return decoded;
}

/** The deposit address is derived here, so nobody can swap it for another one. */
export async function assertValidPayment(
  payment: CheckedPayment & { readonly id: string },
  merchant: Merchant,
): Promise<DecodedId> {
  const { decoded, adapter, anchor } = verifyPaymentId(payment.id, merchant);
  const { address } = await adapter.deriveDeposit(decoded, anchor);
  const field = findMismatch(payment, decoded, {
    family: adapter.family,
    registry: merchant.chains.registry,
    formatAddress: (bytes) => adapter.formatAddress(bytes, decoded.fields.networkRef),
    depositAddress: address,
  });
  if (field === undefined) return decoded;
  throw new DestinationMismatchError(field, `The payment's ${field} disagrees with its own id`);
}
