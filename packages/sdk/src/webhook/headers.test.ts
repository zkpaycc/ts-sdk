import { describe, expect, it } from 'vitest';
import { readDeliveryHeaders, type WebhookHeaders } from './headers.js';

const HEADERS = {
  'webhook-id': 'evt_1',
  'webhook-timestamp': '1767176551',
  'webhook-signature': 'eip712v1,0x1,0x2',
};
const DELIVERY = { id: 'evt_1', timestamp: 1_767_176_551, signature: 'eip712v1,0x1,0x2' };

describe('readDeliveryHeaders', () => {
  it.each<[string, WebhookHeaders]>([
    ['the Headers of fetch', new Headers(HEADERS)],
    ['another implementation of Headers', { get: (name) => new Headers(HEADERS).get(name) }],
    ['the plain object of Node', HEADERS],
    ['lists of values', { ...HEADERS, 'webhook-id': ['evt_1', 'evt_2'] }],
    [
      'other capitals and spaces around a value',
      {
        'Webhook-Id': ' evt_1 ',
        'WEBHOOK-TIMESTAMP': '1767176551',
        'Webhook-Signature': 'eip712v1,0x1,0x2',
      },
    ],
  ])('reads %s', (_label, headers) => {
    expect(readDeliveryHeaders(headers)).toEqual(DELIVERY);
  });

  it.each(Object.keys(HEADERS))('needs %s', (name) => {
    for (const value of [undefined, '', ' ', []]) {
      expect(() => readDeliveryHeaders({ ...HEADERS, [name]: value })).toThrow(
        expect.objectContaining({ code: 'missing_header' }) as Error,
      );
    }
  });

  it.each(['1767176551.5', '-1', '1e9', 'now', '9999999999999'])(
    'refuses the timestamp %s',
    (timestamp) => {
      expect(() => readDeliveryHeaders({ ...HEADERS, 'webhook-timestamp': timestamp })).toThrow(
        expect.objectContaining({ code: 'missing_header' }) as Error,
      );
    },
  );
});
