import { describe, expect, it } from 'vitest';
import { bytesEqual, bytesToHex, hexToBytes } from '../bytes.js';
import {
  digest,
  digestHex,
  markedGroup,
  orderNonce,
  parsePaymentRef,
  paymentRef,
  randomNonce,
} from './digest.js';
import { decodePayload, encodePayload } from './payload.js';

const SAMPLE_DIGESTS: readonly {
  readonly family: string;
  readonly payloadHex: string;
  readonly digestHex: string;
  readonly paymentRef: string;
}[] = [
  {
    family: 'eip155',
    payloadHex:
      '02010102210514a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a11411111111111111111111111111111111111111119f3a6c1e5b7d2048aa61c3f09e4d7b120114833589fcd6edb6e08f4c7c32d4f71b54bda02913020405f5e10003046955b900',
    digestHex: '3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437',
    paymentRef: '7W301-Z651K',
  },
  {
    family: 'tron',
    payloadHex:
      '020201042b6653dc14a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a21422222222222222222222222222222222222222229f3a6c1e5b7d2048aa61c3f09e4d7b120114a614f803b6fd780986a42c78ec9c7f77e6ded13c020405f5e10003046955b900',
    digestHex: 'f87796250abf1442afb298b85fec39e600e9aa4e2cdd48707fb118f9e4cdffb8',
    paymentRef: 'Z1VSC-98AQW',
  },
  {
    family: 'solana',
    payloadHex:
      '0203012045296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef020a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a32033333333333333333333333333333333333333333333333333333333333333339f3a6c1e5b7d2048aa61c3f09e4d7b12012100c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61020405f5e10003046955b900',
    digestHex: '0543e990967244e6b6f1f7b4d0c62a7afcc13f7739d3d6de9ce9aa6a64ae465a',
    paymentRef: '0N1YK-44PE9',
  },
  {
    family: 'tvm',
    payloadHex:
      '02040104ffffff1120a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a42044444444444444444444444444444444444444444444444444444444444444449f3a6c1e5b7d2048aa61c3f09e4d7b120120b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe020405f5e10003046955b900',
    digestHex: '8c00a4c37d25f5d97dc5490c4dd2aa751eb645e8fb58a269730c896a389b3391',
    paymentRef: 'HG0A9-GVX4Q',
  },
  {
    family: 'sui',
    payloadHex:
      '0205010435834a8a20a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a52055555555555555555555555555555555555555555555555555555555555555559f3a6c1e5b7d2048aa61c3f09e4d7b12014e3078646261333436373265333063623036356231663933653361623535333138373638666436666566363663313539343263396637636238343665326639303065373a3a757364633a3a55534443020405f5e10003046955b900',
    digestHex: '6c4196ee4465fdd917f19c9eab5e3eb2ce4b7f822d10f1e21138a25d2743bb1f',
    paymentRef: 'DH0SD-VJ4CQ',
  },
  {
    family: 'near',
    payloadHex:
      '020801076d61696e6e657420a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a80d6d65726368616e742e6e6561729f3a6c1e5b7d2048aa61c3f09e4d7b12014031373230383632386638346635643661643333663064613362626265623237666663623339386561633530316133316264366164323031316533363133336131020405f5e10003046955b900',
    digestHex: '6106cafa2468e582f090c139e2d4e2faae43d83233e9e169e527c6d7667d8e90',
    paymentRef: 'C43CN-YH4D3',
  },
];

describe('digest, paymentRef, markedGroup, nonces (ID-05)', () => {
  it('matches all six sample digests and payment refs plus max-512 digest', () => {
    for (const sample of SAMPLE_DIGESTS) {
      const payload = hexToBytes(sample.payloadHex);
      const d = digest(payload);
      expect(d.length).toBe(32);
      expect(digestHex(payload)).toBe(sample.digestHex);
      expect(paymentRef(d)).toBe(sample.paymentRef);
    }

    const eip155 = decodePayload(hexToBytes(SAMPLE_DIGESTS[0]?.payloadHex ?? ''));
    const max512 = encodePayload({
      ...eip155.fields,
      terms: [...eip155.fields.terms, { tag: 0x7f, value: new Uint8Array(410) }],
    });
    expect(digestHex(max512)).toBe(
      'a73d459fe60ef5f2633424c7a88a665c702700f0e2a80b2f13016b488a29153d',
    );
  });

  it('normalizes user-entered payment refs and rejects invalid ones', () => {
    expect(parsePaymentRef('7w301-z651k')).toBe('7W301-Z651K');
    expect(parsePaymentRef('7W301Z651K')).toBe('7W301-Z651K');
    expect(parsePaymentRef('7W3O1 Z65lK')).toBe('7W301-Z651K');
    expect(parsePaymentRef(' 7w3i1 - z65Lk ')).toBe('7W311-Z651K');

    expect(() => parsePaymentRef('7W301-Z651')).toThrow(RangeError);
    expect(() => parsePaymentRef('7W301-Z651U')).toThrow(RangeError); // U not in Crockford
  });

  it('computes markedGroup reference outputs including NEAR named-account exception', () => {
    const evm = markedGroup('0x9F3a6c1e5B7D2048aA61c3f09E4D7B12AA61C3F0');
    expect(evm.index).toBe(3);
    expect(evm.groups[evm.index]).toBe('7D20');
    expect(evm.groups.join('')).toBe('0x9F3a6c1e5B7D2048aA61c3f09E4D7B12AA61C3F0');

    const tron = markedGroup('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
    expect(tron.index).toBe(2);
    expect(tron.groups[tron.index]).toBe('KQxG');
    expect(tron.groups.join('')).toBe('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');

    // NEAR named-account exception (D-172)
    expect(markedGroup('merchant.near')).toEqual({ groups: ['merchant.near'], index: -1 });
    expect(markedGroup('sub.merchant.testnet')).toEqual({
      groups: ['sub.merchant.testnet'],
      index: -1,
    });

    // NEAR 0u universal account IS chunked
    const nearUniversal = markedGroup('0u1234567890abcdef1234567890abcdef12345678');
    expect(nearUniversal.index).toBeGreaterThanOrEqual(2);
    expect(nearUniversal.groups.length).toBe(11);

    // Short string < 5 chunks uses floor((n - 1) / 2)
    expect(markedGroup('abcdefgh')).toEqual({ groups: ['abcd', 'efgh'], index: 0 });
    expect(markedGroup('abcdefghijkl')).toEqual({ groups: ['abcd', 'efgh', 'ijkl'], index: 1 });
  });

  it('generates distinct 16-byte CSPRNG nonces and spec-matching HMAC order nonces', () => {
    const a = randomNonce();
    const b = randomNonce();
    expect(a.length).toBe(16);
    expect(b.length).toBe(16);
    expect(bytesEqual(a, b)).toBe(false);

    // Reference vector from SPEC.md Appendix A.4 & 03-payment-id.md
    const secret = hexToBytes('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f');
    const nonce = orderNonce(secret, 'order-1001');
    expect(nonce.length).toBe(16);
    expect(bytesToHex(nonce)).toBe('83e4cc913a2c0be29d6fe1ef28509887');
    expect(bytesEqual(orderNonce(secret, 'order-1001'), nonce)).toBe(true);
    expect(bytesEqual(orderNonce(secret, 'order-1002'), nonce)).toBe(false);

    // Rejects secrets shorter than 32 bytes.
    expect(() => orderNonce(new Uint8Array(0), 'order-1')).toThrow(RangeError);
    expect(() => orderNonce(new Uint8Array(16), 'order-1')).toThrow(RangeError);
    expect(() => orderNonce(new Uint8Array(31), 'order-1')).toThrow(RangeError);
  });
});
