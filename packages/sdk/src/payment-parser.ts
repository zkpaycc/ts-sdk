import { UnsupportedFamilyError, decodeId, familyNameByCode } from '@zkpay/core';
import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { addressFormatOf } from './address-format.js';
import type { PayerPayment } from './api/types.js';
import { DestinationMismatchError } from './errors.js';
import { findMismatch } from './payment-check.js';
import { asPayerPayment } from './payment-shape.js';

/**
 * Checks neither `deposit_address` nor whose wallet is paid. Do both before you show an address.
 */
export function parsePayment(id: string, answer: unknown): PayerPayment {
  const decoded = decodeId(id);
  const payment = asPayerPayment(answer);
  if (payment.id !== id.toLowerCase()) {
    throw new DestinationMismatchError('id', 'The API returned another payment than you asked for');
  }
  const { family: code } = decoded.fields;
  const family = familyNameByCode(code) ?? String(code);
  const formatAddress = addressFormatOf(family);
  if (formatAddress === undefined) throw new UnsupportedFamilyError(family);
  const registry = createRegistryClient(getSnapshot());
  const field = findMismatch(payment, decoded, { family, registry, formatAddress });
  if (field !== undefined) {
    throw new DestinationMismatchError(field, `The payment's ${field} disagrees with its own id`);
  }
  return payment;
}
