import { describe, expect, it } from 'vitest';
import { EXAMPLE } from '../../test/spec-example.js';
import type { IdErrorCode } from '../errors.js';
import { parse } from './parse.js';

const { fields: FIELDS, id: ID, digest: HASH } = EXAMPLE;
const EVM_ADDRESS = '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1';

function readId(text: string, from: 'text' | 'url'): void {
  expect(parse(text)).toMatchObject({ kind: 'id', from, id: { fields: FIELDS } });
}

function readError(text: string, code: IdErrorCode): void {
  expect(parse(text)).toMatchObject({ kind: 'error', error: { code } });
}

describe('parse', () => {
  it.each([
    ['', ID],
    [' with spaces around it', `  ${ID}\n`],
    [' in capitals', ID.toUpperCase()],
    [' broken into lines', `${ID.slice(0, 55)}\r\n  ${ID.slice(55, 90)}\t\n${ID.slice(90)}`],
  ])('reads a payment id%s', (_how, text) => {
    readId(text, 'text');
  });

  it.each([
    `https://pay.zkpay.cc/p/${ID}`,
    `https://pay.zkpay.cc/#/p/${ID}`,
    `https://example.org/P/${ID.toUpperCase()}`,
    `https://pay.zkpay.cc/x/${ID}/`,
    `http://mirror.example/#/x/${ID}`,
    `https://pay.zkpay.cc/p/${ID}?lang=en`,
    `https://pay.zkpay.cc/p/${ID}%20`,
  ])('reads the payment id of the link %s', (link) => {
    readId(link, 'url');
  });

  it.each([
    ['mixed letters', `Z${ID.slice(1)}`, 'ID_TEXT_CASE'],
    ['a damaged id', `${ID.slice(0, -1)}q`, 'ID_TEXT_CHECKSUM'],
    ['a damaged id in a link', `https://pay.zkpay.cc/p/${ID.slice(0, -1)}q`, 'ID_TEXT_CHECKSUM'],
    ['8,193 bytes', 'a'.repeat(8_193), 'PARSE_INPUT_TOO_LONG'],
    ['8,193 bytes in 2,731 characters', '€'.repeat(2_731), 'PARSE_INPUT_TOO_LONG'],
  ] as const)('says what is wrong with %s', (_what, text, code) => {
    readError(text, code);
  });

  it.each([
    ['nothing', ''],
    ['spaces', '   '],
    ['a sentence', 'not a payment at all!'],
    ['a link of a shop', 'https://shop.example/p/red-tshirt'],
    ['a link to another page', `https://pay.zkpay.cc/help/${ID}`],
    ['a link inside a link', `https://evil.test/p/${encodeURIComponent(`https://pay.zkpay.cc/p/${ID}`)}`],
    ['a link that nobody can decode', 'https://pay.zkpay.cc/p/%ZZ'],
    ['a link without a host', 'https://'],
    ['the link of a transaction', `https://etherscan.io/tx/0x${HASH}`],
  ])('does not know %s', (_what, text) => {
    expect(parse(text)).toEqual({ kind: 'unknown' });
  });

  it('gives everything that 64 hex digits with 0x can be', () => {
    expect(parse(`0x${HASH.toUpperCase()}`)).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['eip155'], hash: `0x${HASH}` },
        { kind: 'address', family: 'sui', address: `0x${HASH}` },
        { kind: 'digest', digest: HASH, needsServer: true },
      ],
    });
  });

  it('gives everything that 64 hex digits can be', () => {
    expect(parse(HASH)).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['tron', 'tvm'], hash: HASH },
        { kind: 'address', family: 'near', address: HASH },
        { kind: 'digest', digest: HASH, needsServer: true },
      ],
    });
  });

  it('gives a transaction hash of Solana', () => {
    const hash = '5'.repeat(88);
    expect(parse(hash)).toEqual({
      kind: 'candidates',
      items: [{ kind: 'txHash', families: ['solana'], hash }],
    });
  });

  it('gives a transaction hash and an address for 43 base58 digits', () => {
    const text = '5'.repeat(43);
    expect(parse(text)).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['sui', 'near'], hash: text },
        { kind: 'address', family: 'solana', address: text },
      ],
    });
  });

  it('gives a transaction hash for short base58 and TON base64 digests', () => {
    const shortB58 = '5'.repeat(32);
    expect(parse(shortB58)).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['sui', 'near'], hash: shortB58 },
        { kind: 'address', family: 'solana', address: shortB58 },
      ],
    });
    const tonB64 = `${'A'.repeat(43)}=`;
    expect(parse(tonB64)).toEqual({
      kind: 'candidates',
      items: [{ kind: 'txHash', families: ['tvm'], hash: tonB64 }],
    });
  });

  it('gives a transaction hash and a TRON address for a 34-char base58 address', () => {
    const address = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
    expect(parse(address)).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['sui', 'near'], hash: address },
        { kind: 'address', family: 'tron', address },
      ],
    });
  });

  it.each([
    ['eip155', EVM_ADDRESS],
    ['tvm', `UQ${'A'.repeat(43)}JKZ`],
    ['tvm', `-1:${HASH}`],
    ['near', 'merchant.near'],
    ['near', '0s1234567890abcdef1234567890abcdef12345678'],
    ['near', `0u${'a'.repeat(52)}`],
  ])('gives the %s address %s', (family, address) => {
    expect(parse(address)).toEqual({
      kind: 'candidates',
      items: [{ kind: 'address', family, address }],
    });
  });

  it('gives NEAR too for an EVM address in small letters', () => {
    const address = EVM_ADDRESS.toLowerCase();
    expect(parse(address)).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'address', family: 'eip155', address },
        { kind: 'address', family: 'near', address },
      ],
    });
  });

  it('gives a payment ref the way zkpay writes it', () => {
    expect(parse('7w3o1 z65lk')).toEqual({
      kind: 'candidates',
      items: [{ kind: 'paymentRef', ref: '7W301-Z651K', needsServer: true }],
    });
  });

  it('gives no payment ref for a word of 10 letters', () => {
    expect(parse('university')).toEqual({ kind: 'unknown' });
  });
});
