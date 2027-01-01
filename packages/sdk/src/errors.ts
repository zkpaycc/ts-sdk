import { ZkpayError } from '@zkpay/core';

/** The API can add others. */
export const API_ERROR_CODES = Object.freeze({
  invalidRequest: 'invalid_request',
  invalidId: 'invalid_id',
  invalidKey: 'invalid_key',
  requestTooLarge: 'request_too_large',
  unsupportedFamily: 'unsupported_family',
  unsupportedScheme: 'unsupported_scheme',
  unsupportedAnchor: 'unsupported_anchor',
  schemeIssuanceClosed: 'scheme_issuance_closed',
  networkNotActive: 'network_not_active',
  assetNotSupported: 'asset_not_supported',
  quoteExpired: 'quote_expired',
  unknownTerm: 'unknown_term',
  destinationInvalid: 'destination_invalid',
  destinationRejectsNative: 'destination_rejects_native',
  destinationIsToken: 'destination_is_token',
  destinationManagedByAccount: 'destination_managed_by_account',
  destinationNotPinned: 'destination_not_pinned',
  kindNotSupported: 'kind_not_supported',
  webhookUrlNotAllowed: 'webhook_url_not_allowed',
  endpointUnreachable: 'endpoint_unreachable',
  depositMismatch: 'deposit_mismatch',
  paymentAlreadyRegistered: 'payment_already_registered',
  idempotencyConflict: 'idempotency_conflict',
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  notFound: 'not_found',
  rateLimited: 'rate_limited',
  serviceUnavailable: 'service_unavailable',
  internalError: 'internal_error',
} as const);

export type KnownApiErrorCode = (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];

export type WebhookVerificationErrorCode =
  | 'missing_header'
  | 'stale_timestamp'
  | 'bad_signature'
  | 'id_mismatch'
  | 'payment_id_mismatch'
  | 'merchant_mismatch'
  | 'body_mismatch'
  | 'terms_mismatch';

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

export class DestinationMismatchError extends ZkpayError {
  override readonly name = 'DestinationMismatchError';
  readonly field: string;

  constructor(field: string, message: string) {
    super('DESTINATION_MISMATCH', `${message} (field: ${field}). Treat unexpected mismatches from an API response as a security incident.`);
    this.field = field;
  }
}

export class DestinationRefusedError extends ZkpayError {
  override readonly name = 'DestinationRefusedError';
  readonly reason: string;
  readonly network: string;

  constructor(network: string, reason: string) {
    super(reason, `Destination refused on ${network}: ${reason}`);
    this.reason = reason;
    this.network = network;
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

export class WebhookVerificationError extends ZkpayError {
  override readonly name = 'WebhookVerificationError';
  declare readonly code: WebhookVerificationErrorCode;

  public constructor(code: WebhookVerificationErrorCode, message: string) {
    super(code, message);
  }
}

export class ZkpayApiError extends ZkpayError implements PaymentTrace {
  override readonly name = 'ZkpayApiError';
  readonly status: number;
  readonly param: string | undefined;
  readonly requestId: string | undefined;
  readonly details: Readonly<Record<string, unknown>> | undefined;
  readonly paymentId: string | undefined;
  readonly idempotencyKey: string | undefined;

  constructor(
    params: ErrorOptions &
      PaymentTrace & {
        readonly status: number;
        readonly code: string;
        readonly message: string;
        readonly param?: string | undefined;
        readonly requestId?: string | undefined;
        readonly details?: Readonly<Record<string, unknown>> | undefined;
      },
  ) {
    super(params.code, params.message, 'cause' in params ? { cause: params.cause } : {});
    this.status = params.status;
    this.param = params.param;
    this.requestId = params.requestId;
    this.details = params.details;
    this.paymentId = params.paymentId;
    this.idempotencyKey = params.idempotencyKey;
  }
}
