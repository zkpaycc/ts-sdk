import { ZkpayError } from '@zkpay/core';

/** The codes that `ZkpayApiError.code` has today. The API can add others. */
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
  destinationNotPinned: 'destination_not_pinned',
  kindNotSupported: 'kind_not_supported',
  webhookUrlNotAllowed: 'webhook_url_not_allowed',
  webhookUrlRequiresEndpoint: 'webhook_url_requires_endpoint',
  endpointUnreachable: 'endpoint_unreachable',
  depositMismatch: 'deposit_mismatch',
  paymentAlreadyRegistered: 'payment_already_registered',
  idempotencyConflict: 'idempotency_conflict',
  unauthorized: 'unauthorized',
  forbidden: 'forbidden',
  keyModeMismatch: 'key_mode_mismatch',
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
  | 'destination_not_pinned'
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

/** No usable answer came back: no connection, a timeout, an HTTP error or an unreadable body. */
export class TransportError extends ZkpayError {
  override readonly name = 'TransportError';
  /**
   * Set when `createPayment` got no clear answer. The payment can exist, so look for it with
   * `getPayment(paymentId)` before you create another one.
   */
  readonly paymentId: string | undefined;

  constructor(message: string, options: ErrorOptions & { readonly paymentId?: string } = {}) {
    super('TRANSPORT', message, options);
    this.paymentId = options.paymentId;
  }
}

/** A node answered that it does not do what it was asked. */
export class RpcError extends ZkpayError {
  override readonly name = 'RpcError';
  /** The code of the JSON-RPC error, or the gRPC status on Sui. */
  readonly rpcCode: number | undefined;
  /** For a failed call of an EVM contract, what the contract returned. */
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

/** A balance could not be read, so nothing is known about the money. */
export class BalanceUnreadableError extends ZkpayError {
  override readonly name = 'BalanceUnreadableError';
  constructor(assetId: string) {
    super('BALANCE_UNREADABLE', `${assetId} did not answer with a balance`);
  }
}

/** An RPC endpoint serves another network than the one it was set for. */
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

export class ZkpayApiError extends ZkpayError {
  override readonly name = 'ZkpayApiError';
  readonly status: number;
  readonly param: string | undefined;
  readonly requestId: string | undefined;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(params: {
    readonly status: number;
    readonly code: string;
    readonly message: string;
    readonly param?: string | undefined;
    readonly requestId?: string | undefined;
    readonly details?: Readonly<Record<string, unknown>> | undefined;
  }) {
    super(params.code, params.message);
    this.status = params.status;
    this.param = params.param;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}
