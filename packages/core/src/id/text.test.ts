import { describe, expect, it } from 'vitest';
import { expectIdError } from '../../test/id-error.js';
import { EXAMPLE } from '../../test/spec-example.js';
import { bech32mChecksum, bytesToWords, wordsToText } from './bech32m.js';
import { MAX_ID_TEXT_LENGTH, decodeId, encodeId } from './text.js';

const { fields: FIELDS, payload: PAYLOAD, id: ID } = EXAMPLE;
/** The worked example of the spec with the checksum of bech32 instead of bech32m. */
const BECH32_ID =
  'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusqfqdrl6';
const KELVIN_SIGN = '\u212A';

function replaceAt(text: string, index: number, character: string): string {
  return `${text.slice(0, index)}${character}${text.slice(index + 1)}`;
}

describe('encodeId', () => {
  it('writes the same id from the fields and from the payload', () => {
    expect([encodeId(FIELDS), encodeId(PAYLOAD)]).toEqual([ID, ID]);
  });

  it('refuses a payload that is no payment id', () => {
    expectIdError(() => encodeId(PAYLOAD.subarray(1)), 'ID_FORMAT', 'P2');
  });
});

describe('decodeId', () => {
  it('reads an id', () => {
    expect(decodeId(ID).fields).toEqual(FIELDS);
  });

  it('reads an id in capitals, as QR codes write it', () => {
    expect(decodeId(ID.toUpperCase()).fields).toEqual(FIELDS);
  });

  it('reads the longest id', () => {
    const value = new Uint8Array(512 - PAYLOAD.length - 4);
    const id = encodeId({ ...FIELDS, terms: [...FIELDS.terms, { tag: 0x7f, value }] });
    expect(id).toHaveLength(832);
    expect(MAX_ID_TEXT_LENGTH).toBe(832);
    expect(decodeId(id).payload.length).toBe(512);
  });

  it.each([
    ['51 characters', 'a'.repeat(51), 'ID_TEXT_LENGTH', 'T1'],
    ['833 characters', `BadHrp1${'x'.repeat(826)}`, 'ID_TEXT_LENGTH', 'T1'],
    ['one letter in capitals', replaceAt(ID, 0, 'Z'), 'ID_TEXT_CASE', 'T2'],
    ['another prefix', ID.replace('zkpay', 'other'), 'ID_TEXT_HRP', 'T3'],
    ['no separator', 'q'.repeat(60), 'ID_TEXT_HRP', 'T3'],
    ['a Kelvin sign in the prefix', ID.replace('k', KELVIN_SIGN), 'ID_TEXT_HRP', 'T3'],
    [
      'a Kelvin sign in the prefix of an id in capitals',
      ID.toUpperCase().replace('K', KELVIN_SIGN),
      'ID_TEXT_HRP',
      'T3',
    ],
    ['a Kelvin sign', replaceAt(ID, 10, KELVIN_SIGN), 'ID_TEXT_CHARSET', 'T4'],
    ['a letter that ids do not use', replaceAt(ID, 10, 'b'), 'ID_TEXT_CHARSET', 'T4'],
    ['a wrong last letter', replaceAt(ID, ID.length - 1, 'q'), 'ID_TEXT_CHECKSUM', 'T5'],
    ['the older bech32 checksum', BECH32_ID, 'ID_TEXT_BECH32', 'T6'],
    ['a payload that breaks a rule', textOf(PAYLOAD.with(0, 1)), 'ID_FORMAT', 'P2'],
  ] as const)('refuses %s', (_what, text, code, rule) => {
    expectIdError(() => decodeId(text), code, rule);
  });

  it('refuses bits behind the last byte that are not zero', () => {
    const words = bytesToWords(PAYLOAD);
    const last = words.length - 1;
    const changed = words.with(last, (words[last] ?? 0) ^ 1);
    expectIdError(() => decodeId(textOfWords(changed)), 'ID_TEXT_PADDING', 'T7');
  });
});

function textOf(payload: Uint8Array): string {
  return textOfWords(bytesToWords(payload));
}

function textOfWords(words: readonly number[]): string {
  return `zkpay1${wordsToText([...words, ...bech32mChecksum('zkpay', words)])}`;
}
