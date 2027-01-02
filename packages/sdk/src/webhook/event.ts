import { isRecord, parseJson } from '@zkpay/core/adapter-internal';
import { bytesToUtf8Strict } from '@zkpay/core/bytes';
import type { PaymentSettlement, PaymentTransfer, PayerPayment } from '../api/types.js';
import { WebhookVerificationError } from '../errors.js';

export interface WebhookEvent {
  readonly object: string;
  readonly id: string;
  /** zkpay can add new ones, so ignore a type you don't know. */
  readonly type: string;
  readonly version: number;
  readonly created_at: string;
  readonly data: {
    /** On every `payment.*` event. */
    readonly payment?: PayerPayment;
    readonly transfer?: PaymentTransfer;
    readonly settlement?: PaymentSettlement;
    /** On events without a payment. */
    readonly merchant_id?: string;
    readonly [key: string]: unknown;
  };
}

export function parseEvent(body: Uint8Array, webhookId: string): WebhookEvent {
  const event = parseJson(bytesToUtf8Strict(body) ?? '');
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
