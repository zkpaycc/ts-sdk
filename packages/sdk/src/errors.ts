import { ZkpayError } from '@zkpay/core';

/**
 * Known API v2 error codes (`05-backend/README.md` "Errors").
 * `ZkpayApiError.code` remains an open `string` so unknown future codes never throw.
 */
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
  ratesUnavailable: 'rates_unavailable',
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
  constructor(message: string) {
    super('SDK_CONFIG', message);
    this.name = 'SdkConfigError';
  }
}

export class AmountError extends ZkpayError {
  constructor(message: string) {
    super('INVALID_AMOUNT', message);
    this.name = 'AmountError';
  }
}

export class DestinationMismatchError extends ZkpayError {
  readonly field: string;

  constructor(field: string, message: string) {
    super('DESTINATION_MISMATCH', `${message} (field: ${field}). Treat unexpected mismatches from an API response as a security incident.`);
    this.name = 'DestinationMismatchError';
    this.field = field;
  }
}

export class DestinationRefusedError extends ZkpayError {
  readonly reason: string;
  readonly network: string;

  constructor(network: string, reason: string) {
    super(reason, `Destination refused on ${network}: ${reason}`);
    this.name = 'DestinationRefusedError';
    this.reason = reason;
    this.network = network;
  }
}

export class WebhookVerificationError extends ZkpayError {
  override readonly code: WebhookVerificationErrorCode;

  constructor(code: WebhookVerificationErrorCode, message: string) {
    super(code, message);
    this.name = 'WebhookVerificationError';
    this.code = code;
  }
}

export class ZkpayApiError extends ZkpayError {
  readonly status: number;
  readonly param: string | undefined;
  readonly requestId: string | undefined;
  readonly details: Readonly<Record<string, unknown>> | undefined;

  constructor(params: {
    readonly status: number;
    readonly code: string;
    readonly message: string;
    readonly param?: string;
    readonly requestId?: string;
    readonly details?: Readonly<Record<string, unknown>>;
  }) {
    super(params.code, params.message);
    this.name = 'ZkpayApiError';
    this.status = params.status;
    this.param = params.param;
    this.requestId = params.requestId;
    this.details = params.details;
  }
}
