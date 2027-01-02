import { ZkpayError } from '@zkpay/core';

export {
  AmountError,
  BalanceUnreadableError,
  PaymentFailedError,
  PaymentRefusedError,
  PaymentUnconfirmedError,
  RpcError,
  SdkConfigError,
  TransportError,
  WrongNetworkError,
  type PaymentRefusalReason,
  type PaymentTrace,
} from '@zkpay/core';

/** The API can add others. */
export const API_ERROR_CODES = Object.freeze({
  invalidRequest: 'invalid_request',
  invalidId: 'invalid_id',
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
  unfundedDestination: 'unfunded_destination',
  signinInvalid: 'signin_invalid',
  signinChainUnsupported: 'signin_chain_unsupported',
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

export class DestinationMismatchError extends ZkpayError {
  override readonly name = 'DestinationMismatchError';
  readonly field: string;

  constructor(field: string, message: string) {
    super(
      'DESTINATION_MISMATCH',
      `${message} (field: ${field}). Treat unexpected mismatches from an API response as a security incident.`,
    );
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
  readonly paymentId: string | undefined;
  readonly idempotencyKey: string | undefined;

  constructor(
    params: ErrorOptions & {
      readonly status: number;
      readonly code: string;
      readonly message: string;
      readonly param?: string | undefined;
      readonly requestId?: string | undefined;
      readonly details?: Readonly<Record<string, unknown>> | undefined;
      readonly paymentId?: string | undefined;
      readonly idempotencyKey?: string | undefined;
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
