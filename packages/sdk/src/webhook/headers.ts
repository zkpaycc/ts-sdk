import { WebhookVerificationError } from '../errors.js';

/** The `Headers` of any `fetch` implementation, or the plain object of Node and Express. */
export type WebhookHeaders =
  | { get(name: string): string | null }
  | Readonly<Record<string, string | readonly string[] | undefined>>;

export interface DeliveryHeaders {
  readonly id: string;
  readonly timestamp: number;
  readonly signature: string;
}

const TIMESTAMP_RE = /^[0-9]{1,12}$/;

function hasGetter(headers: WebhookHeaders): headers is { get(name: string): string | null } {
  return typeof headers.get === 'function';
}

function readHeader(headers: WebhookHeaders, name: string): string {
  if (hasGetter(headers)) return headers.get(name)?.trim() ?? '';
  const [, value] = Object.entries(headers).find(([key]) => key.toLowerCase() === name) ?? [];
  const text = typeof value === 'string' ? value : value?.[0];
  return text?.trim() ?? '';
}

export function readDeliveryHeaders(headers: WebhookHeaders): DeliveryHeaders {
  const id = readHeader(headers, 'webhook-id');
  const timestamp = readHeader(headers, 'webhook-timestamp');
  const signature = readHeader(headers, 'webhook-signature');
  if (id === '' || signature === '' || !TIMESTAMP_RE.test(timestamp)) {
    throw new WebhookVerificationError(
      'missing_header',
      'webhook-id, webhook-timestamp or webhook-signature is missing or malformed',
    );
  }
  return { id, timestamp: Number(timestamp), signature };
}
