import { describe, expect, it } from 'vitest';
import { expectIdError } from '../../test/id-error.js';
import { NONCE, paymentFields } from '../../test/payment-fields.js';
import { EXAMPLE, USDC } from '../../test/spec-example.js';
import { bytesToHex, concatBytes, hexToBytes } from '../bytes.js';
import { IdError } from '../errors.js';
import { decodePayload, encodePayload } from './payload.js';
import { CORE_TERM_TAGS, type IdFields, type Term } from './types.js';

const { payload: PAYLOAD, fields: FIELDS } = EXAMPLE;
/** Any amount of ether on Base, 64 bytes. */
const BARE = encodePayload(paymentFields('eip155'));

function withTerms(...terms: readonly Term[]): Required<IdFields> {
  return paymentFields('eip155', { terms });
}

function changed(payload: Uint8Array, offset: number, byte: number): Uint8Array {
  return payload.with(offset, byte);
}

function appended(payload: Uint8Array, ...bytes: readonly number[]): Uint8Array {
  return concatBytes([payload, Uint8Array.from(bytes)]);
}

describe('decodePayload', () => {
  it('reads the example of the spec', () => {
    expect(decodePayload(PAYLOAD)).toEqual({
      format: 0x02,
      fields: FIELDS,
      payload: PAYLOAD,
      familyName: 'eip155',
      familyKnown: true,
      schemeKnown: true,
      terms: { asset: USDC, amount: 100_000_000n, quoteExpiry: 1_767_225_600n },
      unknownTerms: [],
      payable: true,
    });
  });

  it('gives a copy, so that nobody changes the id through the input', () => {
    const input = PAYLOAD.slice();
    const { payload, fields } = decodePayload(input);
    input.fill(0);
    expect([payload, fields.networkRef]).toEqual([PAYLOAD, hexToBytes('2105')]);
  });

  it.each([
    ['more than 512 bytes', new Uint8Array(513).fill(2), 'ID_TOO_LONG', 'P1'],
    ['format 0', changed(PAYLOAD, 0, 0), 'ID_FORMAT', 'P2'],
    ['format 1', changed(PAYLOAD, 0, 1), 'ID_FORMAT', 'P2'],
    ['format 3', changed(PAYLOAD, 0, 3), 'ID_FORMAT', 'P2'],
    ['family 0', changed(PAYLOAD, 1, 0), 'ID_FAMILY', 'P3'],
    [
      'family 1 in the long form',
      concatBytes([hexToBytes('02ff0001'), PAYLOAD.subarray(2)]),
      'ID_FAMILY',
      'P3',
    ],
    [
      'family 0xff, the escape itself',
      concatBytes([hexToBytes('02ff00ff'), PAYLOAD.subarray(2)]),
      'ID_FAMILY',
      'P3',
    ],
    ['scheme 0', changed(PAYLOAD, 2, 0), 'ID_SCHEME', 'P4'],
    [
      'a length of 254 in the long form',
      appended(BARE, 0x7f, 0xff, 0x00, 0xfe, ...new Uint8Array(254)),
      'ID_LENGTH',
      'P5',
    ],
    ['nothing', new Uint8Array(0), 'ID_TRUNCATED', 'P6'],
    ['only a format', PAYLOAD.subarray(0, 1), 'ID_TRUNCATED', 'P6'],
    ['half of a long family code', hexToBytes('02ff01'), 'ID_TRUNCATED', 'P6'],
    ['no scheme', PAYLOAD.subarray(0, 2), 'ID_TRUNCATED', 'P6'],
    ['a cut destination', BARE.subarray(0, 40), 'ID_TRUNCATED', 'P6'],
    ['a nonce of 15 bytes', BARE.subarray(0, 63), 'ID_TRUNCATED', 'P6'],
    ['a term without a length', appended(BARE, 0x02), 'ID_TRUNCATED', 'P6'],
    ['a cut term', appended(BARE, 0x02, 0x04, 0x01, 0x02), 'ID_TRUNCATED', 'P6'],
    ['half of a long length', appended(BARE, 0x7f, 0xff, 0x01), 'ID_TRUNCATED', 'P6'],
    [
      'an empty destination',
      concatBytes([BARE.subarray(0, 27), Uint8Array.of(0), NONCE]),
      'ID_FIELD_EMPTY',
      'P7',
    ],
    ['a term with tag 0', appended(BARE, 0x00, 0x01, 0x01), 'ID_TERM_ORDER', 'P11'],
    ['the same term twice', appended(BARE, 0x02, 1, 1, 0x02, 1, 2), 'ID_TERM_ORDER', 'P11'],
    ['terms in the wrong order', appended(BARE, 0x03, 1, 1, 0x02, 1, 1), 'ID_TERM_ORDER', 'P11'],
  ] as const)('refuses %s', (_what, payload, code, rule) => {
    expectIdError(() => decodePayload(payload), code, rule);
  });

  it('checks only the network of a scheme it does not know', () => {
    const fields = paymentFields('eip155', {
      scheme: 2,
      anchor: Uint8Array.of(0xaa),
      destination: Uint8Array.of(0xbb),
      terms: [{ tag: CORE_TERM_TAGS.asset, value: Uint8Array.of(0xcc) }],
    });
    expect(decodePayload(encodePayload(fields))).toMatchObject({
      familyKnown: true,
      schemeKnown: false,
      fields,
    });
  });

  it('checks nothing of a family it does not know, and names it', () => {
    const fields = { ...paymentFields('eip155', { networkRef: Uint8Array.of(0, 0) }), family: 0x06 };
    expect(decodePayload(encodePayload(fields))).toMatchObject({
      familyName: 'aptos',
      familyKnown: false,
      schemeKnown: false,
      fields,
    });
  });

  it('keeps an unknown term that a payer may ignore', () => {
    const term = { tag: 0x7f, value: hexToBytes('dead') };
    expect(decodePayload(encodePayload(withTerms(term)))).toMatchObject({
      payable: true,
      unknownTerms: [{ ...term, mustUnderstand: false }],
    });
  });

  it('is not payable with an unknown term that a payer must understand', () => {
    const term = { tag: 0x80, value: hexToBytes('00') };
    expect(decodePayload(encodePayload(withTerms(term)))).toMatchObject({
      payable: false,
      unknownTerms: [{ ...term, mustUnderstand: true }],
    });
  });

  it('never reads bytes that encodePayload would write differently', () => {
    let state = 0x20261220;
    const random = (below: number): number => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) % below;
    };
    let read = 0;
    for (let round = 0; round < 20_000; round += 1) {
      const from = random(PAYLOAD.length);
      const payload = concatBytes([
        PAYLOAD.subarray(0, from),
        Uint8Array.from({ length: random(3) }, () => random(256)),
        PAYLOAD.subarray(from + random(3)),
      ]);
      try {
        const { fields } = decodePayload(payload);
        expect(bytesToHex(encodePayload(fields))).toBe(bytesToHex(payload));
        read += 1;
      } catch (error) {
        expect(error).toBeInstanceOf(IdError);
      }
    }
    expect(read).toBeGreaterThan(1_000);
  });
});

describe('encodePayload', () => {
  it('writes the example of the spec', () => {
    expect(encodePayload(FIELDS)).toEqual(PAYLOAD);
  });

  it('writes a family code above 0xff in the long form', () => {
    const payload = encodePayload({ ...paymentFields('eip155'), family: 0x0100 });
    expect(bytesToHex(payload.subarray(0, 5))).toBe('02ff010001');
    expect(decodePayload(payload).fields.family).toBe(0x0100);
  });

  it.each([
    [254, 'fe'],
    [255, 'ff00ff'],
    [256, 'ff0100'],
  ])('writes the length %i as %s', (length, prefix) => {
    const value = new Uint8Array(length).fill(0x42);
    const payload = encodePayload(withTerms({ tag: 0x7f, value }));
    expect(bytesToHex(payload.subarray(BARE.length))).toBe(`7f${prefix}${bytesToHex(value)}`);
    expect(decodePayload(payload).unknownTerms[0]?.value).toEqual(value);
  });

  it('writes up to 512 bytes', () => {
    const value = new Uint8Array(512 - BARE.length - 4);
    expect(encodePayload(withTerms({ tag: 0x7f, value })).length).toBe(512);
  });

  it.each<[string, Partial<IdFields>, code: IdError['code'], rule: string]>([
    ['more than 512 bytes', withTerms({ tag: 0x7f, value: new Uint8Array(445) }), 'ID_TOO_LONG', 'P1'],
    ['family 0', { family: 0 }, 'ID_FAMILY', 'P3'],
    ['the escape as a family', { family: 0xff }, 'ID_FAMILY', 'P3'],
    ['a family of three bytes', { family: 0x10000 }, 'ID_FAMILY', 'P3'],
    ['a family that is no integer', { family: 1.5 }, 'ID_FAMILY', 'P3'],
    ['scheme 0', { scheme: 0 }, 'ID_SCHEME', 'P4'],
    ['scheme 256', { scheme: 256 }, 'ID_SCHEME', 'P4'],
    ['a term of 65,536 bytes', withTerms({ tag: 0x7f, value: new Uint8Array(65_536) }), 'ID_LENGTH', 'P5'],
    ['a nonce of 15 bytes', { nonce: new Uint8Array(15) }, 'ID_TRUNCATED', 'P6'],
    ['an empty network', { networkRef: new Uint8Array(0) }, 'ID_FIELD_EMPTY', 'P7'],
    ['an empty anchor', { anchor: new Uint8Array(0) }, 'ID_FIELD_EMPTY', 'P7'],
    ['an empty destination', { destination: new Uint8Array(0) }, 'ID_FIELD_EMPTY', 'P7'],
    ['a tag of two bytes', withTerms({ tag: 256, value: Uint8Array.of(1) }), 'ID_TERM_ORDER', 'P11'],
    ['the same tag twice', withTerms({ tag: 4, value: NONCE }, { tag: 4, value: NONCE }), 'ID_TERM_ORDER', 'P11'],
    ['an empty asset', withTerms({ tag: CORE_TERM_TAGS.asset, value: new Uint8Array(0) }), 'ID_TERM_VALUE', 'P12'],
    ['an amount of 0', withTerms({ tag: CORE_TERM_TAGS.amount, value: Uint8Array.of(0) }), 'ID_TERM_VALUE', 'P12'],
    ['an amount with a leading zero', withTerms({ tag: CORE_TERM_TAGS.amount, value: Uint8Array.of(0, 1) }), 'ID_TERM_VALUE', 'P12'],
    ['an amount of 33 bytes', withTerms({ tag: CORE_TERM_TAGS.amount, value: new Uint8Array(33).fill(1) }), 'ID_TERM_VALUE', 'P12'],
    ['a quote expiry of 9 bytes', withTerms({ tag: CORE_TERM_TAGS.quoteExpiry, value: new Uint8Array(9).fill(1) }), 'ID_TERM_VALUE', 'P12'],
  ])('refuses %s', (_what, fields, code, rule) => {
    expectIdError(() => encodePayload(paymentFields('eip155', fields)), code, rule);
  });
});
