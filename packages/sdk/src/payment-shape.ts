import type { PayerPayment, Payment, PaymentSettlement, PaymentTransfer } from './api/types.js';
import { TransportError } from './errors.js';

type Check = (value: unknown) => boolean;
type Shape<T> = { readonly [Field in keyof T]-?: Check };

const isText: Check = (value) => typeof value === 'string';
const isBoolean: Check = (value) => typeof value === 'boolean';
const isAmount: Check = (value) => typeof value === 'string' && /^\d+$/.test(value);
const isTime: Check = (value) => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isCount: Check = (value) => Number.isSafeInteger(value) && (value as number) >= 0;

function orNull(check: Check): Check {
  return (value) => value === null || check(value);
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function listOf(check: Check): Check {
  return (value) => Array.isArray(value) && value.every(check);
}

function recordOf(check: Check): Check {
  return (value) => isRecord(value) && Object.values(value).every(check);
}

function shaped<T>(shape: Shape<T>): Check {
  return (value) => isRecord(value) && findUnreadable(value, shape) === undefined;
}

function findUnreadable<T>(
  record: Readonly<Record<string, unknown>>,
  shape: Shape<T>,
): string | undefined {
  return Object.entries<Check>(shape).find(([field, check]) => !check(record[field]))?.[0];
}

const RECEIVED: Shape<PayerPayment['received']> = { confirmed: isAmount, pending: isAmount };

const TRANSFER: Shape<PaymentTransfer> = {
  network: isText,
  tx_hash: isText,
  asset: isText,
  amount: isAmount,
  from: orNull(isText),
  status: isText,
  match: isText,
  source: isText,
  block_number: isText,
  block_time: isTime,
};

const SETTLEMENT: Shape<PaymentSettlement> = {
  network: isText,
  tx_hash: isText,
  kind: isText,
  asset: isText,
  merchant_amount: isAmount,
  fee_amount: isAmount,
  swept_by: orNull(isText),
  block_time: isTime,
};

const PAYER_PAYMENT: Shape<PayerPayment> = {
  id: isText,
  digest: isText,
  ref: isText,
  scheme: isText,
  network: isText,
  anchor: isText,
  destination: isText,
  deposit_address: isText,
  asset: isText,
  amount: orNull(isAmount),
  quote_expiry: orNull(isTime),
  kind: isText,
  livemode: isBoolean,
  status: isText,
  amount_status: isText,
  settlement_status: isText,
  destination_retired_at: orNull(isTime),
  tolerance_bps: isCount,
  received: shaped(RECEIVED),
  transfers: listOf(shaped(TRANSFER)),
  settlements: listOf(shaped(SETTLEMENT)),
  exceptions: listOf(isText),
  metadata: recordOf(isText),
  redirect_url: orNull(isText),
  created_at: isTime,
  sequence: isCount,
};

const CHECKOUT_SETTINGS: Shape<
  Pick<Payment, 'cancel_url' | 'return_on' | 'auto_redirect_seconds'>
> = {
  cancel_url: orNull(isText),
  return_on: isText,
  auto_redirect_seconds: isCount,
};

function assertReadable<T>(answer: unknown, shape: Shape<T>): void {
  if (!isRecord(answer) || !isText(answer['id'])) {
    throw new TransportError('The zkpay API answered without a payment');
  }
  const field = findUnreadable(answer, shape);
  if (field !== undefined) {
    throw new TransportError(`The zkpay API answered with a payment whose ${field} cannot be read`);
  }
}

export function asPayerPayment(answer: unknown): PayerPayment {
  assertReadable(answer, PAYER_PAYMENT);
  return answer as PayerPayment;
}

/** Its link isn't checked, because the SDK makes the link itself. */
export function asPayment(answer: unknown): Omit<Payment, 'checkout_url'> {
  assertReadable(answer, { ...PAYER_PAYMENT, ...CHECKOUT_SETTINGS });
  return answer as Omit<Payment, 'checkout_url'>;
}
