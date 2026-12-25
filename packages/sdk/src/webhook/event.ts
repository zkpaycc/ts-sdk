import { bytesToUtf8Strict } from '@zkpay/core/bytes';
import type { PaymentSettlement, PaymentTransfer, WebhookPayment } from '../api/types.js';
import { WebhookVerificationError } from '../errors.js';

export interface WebhookEvent {
  readonly object: string;
  readonly id: string;
  /** Such as `payment.confirmed`. zkpay can add new ones, so ignore a type you don't know. */
  readonly type: string;
  readonly version: number;
  readonly created_at: string;
  readonly data: {
    /** On every `payment.*` event. */
    readonly payment?: WebhookPayment;
    /** The transfer that the event is about. */
    readonly transfer?: PaymentTransfer;
    /** The payout that the event is about. */
    readonly settlement?: PaymentSettlement;
    /** On events without a payment. */
    readonly merchant_id?: string;
    readonly [key: string]: unknown;
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(body: Uint8Array): unknown {
  const text = bytesToUtf8Strict(body);
  try {
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Reads the event only after its signature was checked. */
export function parseEvent(body: Uint8Array, webhookId: string): WebhookEvent {
  const event = parseJson(body);
  if (!isRecord(event) || event['id'] !== webhookId) {
    throw new WebhookVerificationError(
      'id_mismatch',
      'The body is not a JSON object with the id of the webhook-id header',
    );
  }
  if (typeof event['type'] !== 'string' || !isRecord(event['data'])) {
    throw new WebhookVerificationError('body_mismatch', 'The event has no type or no data');
  }
  return event as unknown as WebhookEvent;
}
