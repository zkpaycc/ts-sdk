import { formatChainAddress } from '@zkpay/chains/addresses';
import {
  UnsupportedFamilyError,
  decodeId,
  familyNameByCode,
  type AnyFamilyAdapter,
} from '@zkpay/core';
import {
  bundledRegistry,
  createRegistryClient,
  type Snapshot,
} from '@zkpay/registry';
import type { PayerPayment } from './api/types.js';
import { DestinationMismatchError } from './errors.js';
import { findMismatch } from './payment-check.js';
import { asPayerPayment } from './payment-shape.js';

export interface ParsePaymentOptions {
  readonly snapshot?: Snapshot | undefined;
  readonly adapters?: readonly AnyFamilyAdapter[] | undefined;
}

/**
 * Checks neither `deposit_address` nor whose wallet is paid. Do both before you show an address.
 */
export function parsePayment(
  id: string,
  answer: unknown,
  options: ParsePaymentOptions = {},
): PayerPayment {
  const decoded = decodeId(id);
  const payment = asPayerPayment(answer);
  if (payment.id !== id.trim().toLowerCase()) {
    throw new DestinationMismatchError('id', 'The API returned another payment than you asked for');
  }
  const { family: code, networkRef } = decoded.fields;
  const custom = options.adapters?.find((adapter) => adapter.code === code);
  const family = custom?.family ?? familyNameByCode(code) ?? String(code);
  const formatAddress =
    custom !== undefined
      ? (bytes: Uint8Array) => custom.formatAddress(bytes, networkRef)
      : (bytes: Uint8Array) => {
          const formatted = formatChainAddress(family, bytes);
          if (formatted === undefined) throw new UnsupportedFamilyError(family);
          return formatted;
        };
  if (custom === undefined && formatChainAddress(family, decoded.fields.anchor) === undefined) {
    throw new UnsupportedFamilyError(family);
  }
  const registry =
    options.snapshot === undefined ? bundledRegistry : createRegistryClient(options.snapshot);
  const field = findMismatch(payment, decoded, { family, registry, formatAddress });
  if (field !== undefined) {
    throw new DestinationMismatchError(field, `The payment's ${field} disagrees with its own id`);
  }
  return payment;
}
