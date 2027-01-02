export type IdErrorCode =
  | 'ID_TOO_LONG'
  | 'ID_FORMAT'
  | 'ID_FAMILY'
  | 'ID_SCHEME'
  | 'ID_LENGTH'
  | 'ID_TRUNCATED'
  | 'ID_FIELD_EMPTY'
  | 'ID_NETWORK'
  | 'ID_ANCHOR'
  | 'ID_DESTINATION'
  | 'ID_TERM_ORDER'
  | 'ID_TERM_VALUE'
  | 'ID_NONCANONICAL'
  | 'ID_TEXT_LENGTH'
  | 'ID_TEXT_CASE'
  | 'ID_TEXT_HRP'
  | 'ID_TEXT_CHARSET'
  | 'ID_TEXT_CHECKSUM'
  | 'ID_TEXT_BECH32'
  | 'ID_TEXT_PADDING'
  | 'PARSE_INPUT_TOO_LONG';

export type AddressErrorCode = 'ADDRESS_SHAPE' | 'ADDRESS_CHECKSUM' | 'ADDRESS_ZERO';

export type AnchorFailure =
  | 'unknown-scheme'
  | 'anchor-mismatch'
  | 'network-mismatch'
  | 'code-mismatch'
  | 'upgradeable'
  | 'not-deployed';

export class ZkpayError extends Error {
  override readonly name: string = 'ZkpayError';
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export class IdError extends ZkpayError {
  override readonly name = 'IdError';
  declare readonly code: IdErrorCode;
  readonly rule?: string;

  constructor(code: IdErrorCode, message: string, rule?: string) {
    super(code, message);
    if (rule !== undefined) this.rule = rule;
  }
}

export class UnsupportedFamilyError extends ZkpayError {
  override readonly name = 'UnsupportedFamilyError';
  declare readonly code: 'UNSUPPORTED_FAMILY';
  readonly family: number | string;

  constructor(family: number | string, message?: string) {
    super('UNSUPPORTED_FAMILY', message ?? `Unsupported family: ${String(family)}`);
    this.family = family;
  }
}

export class UnsupportedSchemeError extends ZkpayError {
  override readonly name = 'UnsupportedSchemeError';
  declare readonly code: 'UNSUPPORTED_SCHEME';
  readonly family: string;
  readonly scheme: number;

  constructor(family: string, scheme: number, message?: string) {
    super('UNSUPPORTED_SCHEME', message ?? `Unsupported scheme: ${family}/${String(scheme)}`);
    this.family = family;
    this.scheme = scheme;
  }
}

export class UnsupportedAnchorError extends ZkpayError {
  override readonly name = 'UnsupportedAnchorError';
  declare readonly code: 'UNSUPPORTED_ANCHOR';
  readonly reason?: AnchorFailure;

  constructor(message: string, reason?: AnchorFailure) {
    super('UNSUPPORTED_ANCHOR', message);
    if (reason !== undefined) this.reason = reason;
  }
}

export class AddressError extends ZkpayError {
  override readonly name = 'AddressError';
  declare readonly code: AddressErrorCode;

  public constructor(code: AddressErrorCode, message: string) {
    super(code, message);
  }
}

export class SdkConfigError extends ZkpayError {
  override readonly name = 'SdkConfigError';
  constructor(message: string) {
    super('SDK_CONFIG', message);
  }
}

export class AmountError extends ZkpayError {
  override readonly name = 'AmountError';
  constructor(message: string) {
    super('INVALID_AMOUNT', message);
  }
}

export type PaymentRefusalReason =
  | 'insufficient_funds'
  | 'amount_too_small'
  | 'destination_frozen'
  | 'unknown_token'
  /** A new try with a new signature can work. */
  | 'expired'
  | 'other';

/** Nothing was sent, and sending it would not have moved the money. */
export class PaymentRefusedError extends ZkpayError {
  override readonly name = 'PaymentRefusedError';
  readonly reason: PaymentRefusalReason;

  constructor(reason: PaymentRefusalReason, detail: string) {
    super('PAYMENT_REFUSED', `The network refuses this payment: ${detail}`);
    this.reason = reason;
  }
}

/** The payment was tried and moved no money, so it can be sent again. */
export class PaymentFailedError extends ZkpayError {
  override readonly name = 'PaymentFailedError';

  constructor(detail: string, options?: ErrorOptions) {
    super('PAYMENT_FAILED', `The payment failed and moved no money: ${detail}`, options);
  }
}

/** The payment may have gone out, so it can still arrive. Sending it again can pay twice. */
export class PaymentUnconfirmedError extends ZkpayError {
  override readonly name = 'PaymentUnconfirmedError';
  /** For `wallet_getCallsStatus`, if the payment went out as a batch and the wallet named it. */
  readonly batchId: string | undefined;
  /** To look the transaction up, if it is known. On Solana, this is its signature. */
  readonly txHash: string | undefined;
  /**
   * A transaction on Solana can't arrive any more once the network is past this height. Not set when
   * the wallet chose the lifetime itself.
   */
  readonly lastValidBlockHeight: bigint | undefined;

  constructor(
    options: ErrorOptions & {
      readonly batchId?: string;
      readonly txHash?: string;
      readonly lastValidBlockHeight?: bigint | undefined;
    } = {},
  ) {
    super(
      'PAYMENT_UNCONFIRMED',
      "The payment may have gone out, and nobody says yet whether it went through. Don't send it again before you know that it failed",
      options,
    );
    this.batchId = options.batchId;
    this.txHash = options.txHash;
    this.lastValidBlockHeight = options.lastValidBlockHeight;
  }
}

/** Set when `createPayment` ended without a clear answer, so that the payment can exist. */
export interface PaymentTrace {
  /** Look for the payment with `getPayment(paymentId)` before you create another one. */
  readonly paymentId?: string | undefined;
  /**
   * Set instead of `paymentId` when the client has an `apiKey`. The same `createPayment` with this
   * key returns the payment if it exists.
   */
  readonly idempotencyKey?: string | undefined;
}

export class TransportError extends ZkpayError implements PaymentTrace {
  override readonly name = 'TransportError';
  readonly paymentId: string | undefined;
  readonly idempotencyKey: string | undefined;

  constructor(message: string, options: ErrorOptions & PaymentTrace = {}) {
    super('TRANSPORT', message, options);
    this.paymentId = options.paymentId;
    this.idempotencyKey = options.idempotencyKey;
  }
}

export class RpcError extends ZkpayError {
  override readonly name = 'RpcError';
  readonly rpcCode: number | undefined;
  readonly data: unknown;

  constructor(
    origin: string,
    error: { readonly code?: number; readonly message?: string; readonly data?: unknown },
  ) {
    super('RPC', `${origin} answered: ${error.message ?? 'an error without a message'}`);
    this.rpcCode = error.code;
    this.data = error.data;
  }
}

export class BalanceUnreadableError extends ZkpayError {
  override readonly name = 'BalanceUnreadableError';
  constructor(assetId: string) {
    super('BALANCE_UNREADABLE', `${assetId} did not answer with a balance`);
  }
}

export class WrongNetworkError extends ZkpayError {
  override readonly name = 'WrongNetworkError';
  readonly expected: string;
  readonly actual: string;

  constructor(origin: string, expected: string, actual: string) {
    super('WRONG_NETWORK', `${origin} serves ${actual}, not ${expected}`);
    this.expected = expected;
    this.actual = actual;
  }
}
