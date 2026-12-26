import { describe, expect, it } from 'vitest';
import { expectIdError } from '../../../test/id-error.js';
import { paymentFields } from '../../../test/payment-fields.js';
import { hexToBytes, utf8ToBytes } from '../../bytes.js';
import type { IdErrorCode } from '../../errors.js';
import { decodePayload, encodePayload } from '../payload.js';
import { CORE_TERM_TAGS, type IdFields } from '../types.js';
import type { KnownFamilyName } from './codes.js';

const SUI = `0x${'2'.padStart(64, '0')}::sui::SUI`;

function asset(value: Uint8Array): Partial<IdFields> {
  return { terms: [{ tag: CORE_TERM_TAGS.asset, value }] };
}

function filled(length: number, first = 1): Uint8Array {
  return new Uint8Array(length).fill(1).fill(first, 0, 1);
}

describe('a payment id', () => {
  it.each<[KnownFamilyName, what: string, Partial<IdFields>]>([
    ['eip155', 'a chain id of 5 bytes', { networkRef: hexToBytes('02a15c308d') }],
    ['eip155', 'an ERC-20 token', asset(filled(20))],
    ['tron', 'a TRC-20 token', asset(filled(20))],
    ['tron', 'a TRC-10 token', asset(hexToBytes('100f4a10'))],
    ['solana', 'an SPL token', asset(filled(33, 0))],
    ['solana', 'a Token-2022 token', asset(filled(33, 1))],
    ['tvm', 'a jetton', asset(filled(32))],
    ['sui', 'a coin type', asset(utf8ToBytes(`0x${'a'.repeat(64)}::usdc::USDC`))],
    ['near', 'a sub-account', { destination: utf8ToBytes('sub.merchant.testnet') }],
    ['near', 'an account of 2 characters', { destination: utf8ToBytes('a1') }],
    ['near', 'an implicit account', { destination: utf8ToBytes('17'.repeat(32)) }],
    ['near', 'the account of an EVM wallet', { destination: utf8ToBytes(`0x${'12'.repeat(20)}`) }],
    ['near', 'a NEP-141 token', asset(utf8ToBytes('usdc.near'))],
  ])('on %s holds %s', (family, _what, fields) => {
    const written = paymentFields(family, fields);
    expect(decodePayload(encodePayload(written)).fields).toEqual(written);
  });

  it.each<[KnownFamilyName, what: string, Partial<IdFields>, IdErrorCode, rule: string]>([
    ['eip155', 'a chain id with a leading zero', { networkRef: hexToBytes('0001') }, 'ID_NETWORK', 'F-eip155-1'],
    ['eip155', 'a chain id of 33 bytes', { networkRef: filled(33) }, 'ID_NETWORK', 'F-eip155-1'],
    ['eip155', 'a short factory', { anchor: filled(19) }, 'ID_ANCHOR', 'F-eip155-2'],
    ['eip155', 'a short destination', { destination: filled(19) }, 'ID_DESTINATION', 'F-eip155-3'],
    ['eip155', 'the zero destination', { destination: new Uint8Array(20) }, 'ID_DESTINATION', 'F-eip155-3'],
    ['eip155', 'the zero token', asset(new Uint8Array(20)), 'ID_TERM_VALUE', 'F-eip155-4'],
    ['tron', 'a chain id with a leading zero', { networkRef: hexToBytes('002b') }, 'ID_NETWORK', 'F-tron-1'],
    ['tron', 'a factory with the prefix of an address', { anchor: filled(21, 0x41) }, 'ID_ANCHOR', 'F-tron-2'],
    ['tron', 'the zero destination', { destination: new Uint8Array(20) }, 'ID_DESTINATION', 'F-tron-3'],
    ['tron', 'the zero token', asset(new Uint8Array(20)), 'ID_TERM_VALUE', 'F-tron-4'],
    ['tron', 'a TRC-10 token of 9 bytes', asset(filled(10, 0x10)), 'ID_TERM_VALUE', 'F-tron-4'],
    ['tron', 'a TRC-10 token with a leading zero', asset(hexToBytes('100001')), 'ID_TERM_VALUE', 'F-tron-4'],
    ['tron', 'a TRC-10 token without its mark', asset(hexToBytes('110f4a10')), 'ID_TERM_VALUE', 'F-tron-4'],
    ['tron', 'a TRC-10 mark without a token', asset(hexToBytes('10')), 'ID_TERM_VALUE', 'F-tron-4'],
    ['solana', 'a short genesis hash', { networkRef: filled(31) }, 'ID_NETWORK', 'F-solana-1'],
    ['solana', 'a short program', { anchor: filled(31) }, 'ID_ANCHOR', 'F-solana-2'],
    ['solana', 'a short destination', { destination: filled(31) }, 'ID_DESTINATION', 'F-solana-3'],
    ['solana', 'the zero destination', { destination: new Uint8Array(32) }, 'ID_DESTINATION', 'F-solana-3'],
    ['solana', 'an unknown token program', asset(filled(33, 2)), 'ID_TERM_VALUE', 'F-solana-4'],
    ['solana', 'the zero mint', asset(new Uint8Array(33)), 'ID_TERM_VALUE', 'F-solana-4'],
    ['solana', 'a mint without its program', asset(filled(32)), 'ID_TERM_VALUE', 'F-solana-4'],
    ['tvm', 'a short global id', { networkRef: filled(3) }, 'ID_NETWORK', 'F-tvm-1'],
    ['tvm', 'a short code hash', { anchor: filled(31) }, 'ID_ANCHOR', 'F-tvm-2'],
    ['tvm', 'a destination with a memo', { destination: filled(33) }, 'ID_DESTINATION', 'F-tvm-3'],
    ['tvm', 'the zero destination', { destination: new Uint8Array(32) }, 'ID_DESTINATION', 'F-tvm-3'],
    ['tvm', 'the zero jetton', asset(new Uint8Array(32)), 'ID_TERM_VALUE', 'F-tvm-4'],
    ['sui', 'a short chain identifier', { networkRef: filled(3) }, 'ID_NETWORK', 'F-sui-1'],
    ['sui', 'a short registry', { anchor: filled(31) }, 'ID_ANCHOR', 'F-sui-2'],
    ['sui', 'a short destination', { destination: filled(31) }, 'ID_DESTINATION', 'F-sui-3'],
    ['sui', 'the zero destination', { destination: new Uint8Array(32) }, 'ID_DESTINATION', 'F-sui-3'],
    ['sui', 'SUI as a token', asset(utf8ToBytes(SUI)), 'ID_TERM_VALUE', 'F-sui-4'],
    ['sui', 'a coin type that is no UTF-8', asset(hexToBytes('ff')), 'ID_TERM_VALUE', 'F-sui-4'],
    ['near', 'a network in capitals', { networkRef: utf8ToBytes('Mainnet') }, 'ID_NETWORK', 'F-near-1'],
    ['near', 'a network with an underscore', { networkRef: utf8ToBytes('my_net') }, 'ID_NETWORK', 'F-near-1'],
    ['near', 'a network name of 33 characters', { networkRef: utf8ToBytes('a'.repeat(33)) }, 'ID_NETWORK', 'F-near-1'],
    ['near', 'a short code hash', { anchor: filled(31) }, 'ID_ANCHOR', 'F-near-2'],
    ['near', 'an account in capitals', { destination: utf8ToBytes('Alice.near') }, 'ID_DESTINATION', 'F-near-3'],
    ['near', 'an account of 1 character', { destination: utf8ToBytes('a') }, 'ID_DESTINATION', 'F-near-3'],
    ['near', 'an account of 65 characters', { destination: utf8ToBytes('a'.repeat(65)) }, 'ID_DESTINATION', 'F-near-3'],
    ['near', 'an account with two dots in a row', { destination: utf8ToBytes('alice..near') }, 'ID_DESTINATION', 'F-near-3'],
    ['near', 'an account that starts with a hyphen', { destination: utf8ToBytes('-alice.near') }, 'ID_DESTINATION', 'F-near-3'],
    ['near', 'a token that is no account', asset(utf8ToBytes('usdc-')), 'ID_TERM_VALUE', 'F-near-4'],
  ])('on %s cannot hold %s', (family, _what, fields, code, rule) => {
    expectIdError(() => encodePayload(paymentFields(family, fields)), code, rule);
  });
});
