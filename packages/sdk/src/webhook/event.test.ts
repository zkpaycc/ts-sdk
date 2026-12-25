import { utf8ToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { parseEvent } from './event.js';

const EVENT = { object: 'event', id: 'evt_1', type: 'payment.seen', data: { payment: { id: 'x' } } };

const parse = (body: unknown): unknown => parseEvent(utf8ToBytes(JSON.stringify(body)), 'evt_1');

describe('parseEvent', () => {
  it('returns the event with everything that this version does not know', () => {
    const event = { ...EVENT, type: 'payment.a_new_type', a_new_field: 1 };

    expect(parse(event)).toEqual(event);
  });

  it.each([null, [], 'text', 1, {}, { ...EVENT, id: 'evt_2' }])(
    'refuses %j, which is not the event that was announced',
    (body) => {
      expect(() => parse(body)).toThrow(
        expect.objectContaining({ code: 'id_mismatch' }) as Error,
      );
    },
  );

  it.each([
    ['no JSON', utf8ToBytes('{"id":"evt_1"')],
    ['broken text', Uint8Array.of(0x22, 0xff, 0x22)],
    ['a byte order mark', utf8ToBytes(`\uFEFF${JSON.stringify(EVENT)}`)],
  ])('refuses %s', (_label, body) => {
    expect(() => parseEvent(body, 'evt_1')).toThrow(
      expect.objectContaining({ code: 'id_mismatch' }) as Error,
    );
  });

  it.each([
    { ...EVENT, type: undefined },
    { ...EVENT, type: 1 },
    { ...EVENT, data: undefined },
    { ...EVENT, data: [] },
  ])('refuses an event without a type or data: %j', (body) => {
    expect(() => parse(body)).toThrow(
      expect.objectContaining({ code: 'body_mismatch' }) as Error,
    );
  });
});
