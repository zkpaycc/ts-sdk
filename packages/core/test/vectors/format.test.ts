import { describe, expect, it } from 'vitest';
import { bytesEqual, bytesToHex, hexToBytes } from '../../src/bytes.js';
import {
  IdError,
  decodeId,
  decodePayload,
  digest,
  digestHex,
  encodeId,
  encodePayload,
  markedGroup,
  orderNonce,
  parsePaymentRef,
  paymentRef,
} from '../../src/index.js';
import { loadFormatVectors } from './load-format-vectors.js';

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const vectors = loadFormatVectors();

function expectIdFailure(fn: () => unknown, expected: { readonly code: string; readonly rule: string }): void {
  let caught: unknown;
  try {
    fn();
  } catch (err: unknown) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(IdError);
  if (caught instanceof IdError) {
    expect(caught.code).toBe(expected.code);
    expect(caught.rule).toBe(expected.rule);
  }
}

describe('spec format golden vectors — Node runner (ID-06)', () => {
  it('verifies all valid.json cases (lowercase, uppercase, encode, decode, digest, ref, payable)', () => {
    expect(vectors.valid.fileVersion).toBe(1);
    expect(vectors.valid.cases.length).toBeGreaterThanOrEqual(22);

    for (const c of vectors.valid.cases) {
      const payload = hexToBytes(c.payloadHex);
      const fields = {
        family: c.fields.family,
        scheme: c.fields.scheme,
        networkRef: hexToBytes(c.fields.networkRef),
        anchor: hexToBytes(c.fields.anchor),
        destination: hexToBytes(c.fields.destination),
        nonce: hexToBytes(c.fields.nonce),
        terms: c.fields.terms.map((t) => ({ tag: t.tag, value: hexToBytes(t.value) })),
      };

      expect(bytesEqual(encodePayload(fields), payload), `${c.name}: encodePayload`).toBe(true);
      expect(encodeId(fields), `${c.name}: encodeId(fields)`).toBe(c.id);
      expect(encodeId(payload), `${c.name}: encodeId(payload)`).toBe(c.id);

      const decPayload = decodePayload(payload);
      const decLower = decodeId(c.id);
      const decUpper = decodeId(c.id.toUpperCase());

      expect(bytesEqual(decPayload.payload, payload), `${c.name}: decodePayload`).toBe(true);
      expect(bytesEqual(decLower.payload, payload), `${c.name}: decodeId lower`).toBe(true);
      expect(bytesEqual(decUpper.payload, payload), `${c.name}: decodeId upper`).toBe(true);
      expect(decLower.payable, `${c.name}: payable`).toBe(c.payable);
      expect(digestHex(payload), `${c.name}: digestHex`).toBe(c.digest);
      expect(paymentRef(digest(payload)), `${c.name}: paymentRef`).toBe(c.paymentRef);
    }
  });

  it('rejects every case in reject-payload.json with exact code and rule', () => {
    expect(vectors.rejectPayload.fileVersion).toBe(1);
    for (const c of vectors.rejectPayload.cases) {
      const payload = hexToBytes(c.payloadHex);
      expectIdFailure(() => decodePayload(payload), c.expect);
      if (c.id !== undefined) {
        expectIdFailure(() => decodeId(c.id ?? ''), c.expect);
      }
    }
  });

  it('rejects every case in reject-family.json with exact code and rule', () => {
    expect(vectors.rejectFamily.fileVersion).toBe(1);
    for (const c of vectors.rejectFamily.cases) {
      const payload = hexToBytes(c.payloadHex);
      expectIdFailure(() => decodePayload(payload), c.expect);
      if (c.id !== undefined) {
        expectIdFailure(() => decodeId(c.id ?? ''), c.expect);
      }
    }
  });

  it('rejects every case in reject-text.json with exact code and rule', () => {
    expect(vectors.rejectText.fileVersion).toBe(1);
    for (const c of vectors.rejectText.cases) {
      expectIdFailure(() => decodeId(c.id), c.expect);
    }
  });

  it('rejects all 42,501 single-character mistype substitutions with ID_TEXT_CHECKSUM (T5)', () => {
    expect(vectors.mistype.fileVersion).toBe(1);
    let total = 0;
    for (const c of vectors.mistype.cases) {
      let count = 0;
      const prefixLen = 'zkpay1'.length;
      for (let i = prefixLen; i < c.id.length; i += 1) {
        const orig = c.id[i];
        for (const ch of BECH32_CHARSET) {
          if (ch === orig) continue;
          const mutated = `${c.id.slice(0, i)}${ch}${c.id.slice(i + 1)}`;
          expectIdFailure(() => decodeId(mutated), c.expect);
          count += 1;
        }
      }
      expect(count, `${c.name}: substitution count`).toBe(c.substitutions);
      total += count;
    }
    expect(total).toBe(42_501);
  });

  it('verifies payment-ref.json, marked-group.json, and hmac-nonce.json', () => {
    for (const c of vectors.paymentRef.cases) {
      if (c.digest !== undefined) {
        expect(paymentRef(hexToBytes(c.digest)), c.name).toBe(c.paymentRef);
      }
      if (c.input !== undefined) {
        expect(parsePaymentRef(c.input), c.name).toBe(c.paymentRef);
      }
    }

    for (const c of vectors.markedGroup.cases) {
      const res = markedGroup(c.address);
      expect(res.groups, `${c.name}: groups`).toEqual(c.groups);
      expect(res.index, `${c.name}: index`).toBe(c.index);
    }

    for (const c of vectors.hmacNonce.cases) {
      const nonce = orderNonce(hexToBytes(c.secretHex), c.orderId);
      expect(bytesToHex(nonce), c.name).toBe(c.nonce);
    }
  });
});
