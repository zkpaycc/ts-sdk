import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type * as CoreModule from '../../src/index.js';
import { loadFormatVectors, type FormatVectorBundle } from '../vectors/load-format-vectors.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_PATH = path.join(THIS_DIR, '.out', 'core.js');

interface BrowserRunSummary {
  readonly validCount: number;
  readonly rejectPayloadCount: number;
  readonly rejectFamilyCount: number;
  readonly rejectTextCount: number;
  readonly mistypeTotal: number;
  readonly paymentRefCount: number;
  readonly markedGroupCount: number;
  readonly hmacNonceCount: number;
  readonly randomNoncesDistinct: boolean;
}

declare global {
  interface Window {
    zkpayCore: typeof CoreModule;
  }
}

test('runs all ID-06 format golden vectors, 42,501 mistypes, and browser WebCrypto nonces', async ({
  page,
}) => {
  expect(
    fs.existsSync(BUNDLE_PATH),
    `Browser bundle missing at ${BUNDLE_PATH}; run pnpm --filter @zkpay/core bundle:browser`,
  ).toBe(true);

  const vectors = loadFormatVectors();
  await page.goto('about:blank');
  await page.addScriptTag({ path: BUNDLE_PATH });

  const summary: BrowserRunSummary = await page.evaluate((bundle: FormatVectorBundle) => {
    const core = window.zkpayCore;
    const charset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

    const hexToBytes = (hex: string): Uint8Array => {
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i += 1) {
        out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      }
      return out;
    };

    const bytesToHex = (bytes: Uint8Array): string => {
      let out = '';
      for (const b of bytes) {
        out += b.toString(16).padStart(2, '0');
      }
      return out;
    };

    const expectErr = (
      fn: () => unknown,
      expected: { readonly code: string; readonly rule: string },
      label: string,
    ): void => {
      try {
        fn();
      } catch (err: unknown) {
        if (!(err instanceof core.IdError)) {
          throw new Error(`${label}: expected IdError, got ${String(err)}`, { cause: err });
        }
        if (err.code !== expected.code || err.rule !== expected.rule) {
          throw new Error(
            `${label}: expected (${expected.code}, ${expected.rule}), got (${err.code}, ${String(err.rule)})`,
            { cause: err },
          );
        }
        return;
      }
      throw new Error(`${label}: expected failure (${expected.code}, ${expected.rule}) but succeeded`);
    };

    // 1. valid.json
    for (const c of bundle.valid.cases) {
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
      if (core.encodeId(fields) !== c.id) {
        throw new Error(`${c.name}: encodeId mismatch`);
      }
      const decLower = core.decodeId(c.id);
      const decUpper = core.decodeId(c.id.toUpperCase());
      const decPayload = core.decodePayload(payload);
      if (
        bytesToHex(decLower.payload) !== c.payloadHex ||
        bytesToHex(decUpper.payload) !== c.payloadHex ||
        bytesToHex(decPayload.payload) !== c.payloadHex
      ) {
        throw new Error(`${c.name}: decode payload mismatch`);
      }
      if (decLower.payable !== c.payable) {
        throw new Error(`${c.name}: payable mismatch`);
      }
      if (core.digestHex(payload) !== c.digest) {
        throw new Error(`${c.name}: digest mismatch`);
      }
      if (core.paymentRef(core.digest(payload)) !== c.paymentRef) {
        throw new Error(`${c.name}: paymentRef mismatch`);
      }
    }

    // 2. reject-payload.json & reject-family.json
    for (const c of bundle.rejectPayload.cases) {
      const payload = hexToBytes(c.payloadHex);
      expectErr(() => core.decodePayload(payload), c.expect, `${c.name}: payload`);
      if (c.id !== undefined) {
        const idStr = c.id;
        expectErr(() => core.decodeId(idStr), c.expect, `${c.name}: id`);
      }
    }
    for (const c of bundle.rejectFamily.cases) {
      const payload = hexToBytes(c.payloadHex);
      expectErr(() => core.decodePayload(payload), c.expect, `${c.name}: payload`);
      if (c.id !== undefined) {
        const idStr = c.id;
        expectErr(() => core.decodeId(idStr), c.expect, `${c.name}: id`);
      }
    }

    // 3. reject-text.json
    for (const c of bundle.rejectText.cases) {
      expectErr(() => core.decodeId(c.id), c.expect, c.name);
    }

    // 4. mistype.json (all 42,501 substitutions)
    let mistypeTotal = 0;
    for (const c of bundle.mistype.cases) {
      let count = 0;
      for (let i = 6; i < c.id.length; i += 1) {
        const orig = c.id[i];
        for (const ch of charset) {
          if (ch === orig) continue;
          const mutated = `${c.id.slice(0, i)}${ch}${c.id.slice(i + 1)}`;
          expectErr(() => core.decodeId(mutated), c.expect, `${c.name}@${String(i)}=${ch}`);
          count += 1;
        }
      }
      if (count !== c.substitutions) {
        throw new Error(`${c.name}: count ${String(count)} !== ${String(c.substitutions)}`);
      }
      mistypeTotal += count;
    }

    // 5. payment-ref.json, marked-group.json, hmac-nonce.json
    for (const c of bundle.paymentRef.cases) {
      if (c.digest !== undefined && core.paymentRef(hexToBytes(c.digest)) !== c.paymentRef) {
        throw new Error(`${c.name}: paymentRef mismatch`);
      }
      if (c.input !== undefined && core.parsePaymentRef(c.input) !== c.paymentRef) {
        throw new Error(`${c.name}: parsePaymentRef mismatch`);
      }
    }
    for (const c of bundle.markedGroup.cases) {
      const mg = core.markedGroup(c.address);
      if (mg.index !== c.index || JSON.stringify(mg.groups) !== JSON.stringify(c.groups)) {
        throw new Error(`${c.name}: markedGroup mismatch`);
      }
    }
    for (const c of bundle.hmacNonce.cases) {
      const nonceHex = bytesToHex(core.orderNonce(hexToBytes(c.secretHex), c.orderId));
      if (nonceHex !== c.nonce) {
        throw new Error(`${c.name}: orderNonce mismatch (${nonceHex} !== ${c.nonce})`);
      }
    }

    // 6. Browser WebCrypto randomNonce check (ID-05 deferred browser check)
    const r1 = core.randomNonce();
    const r2 = core.randomNonce();
    const randomNoncesDistinct =
      r1.length === 16 && r2.length === 16 && bytesToHex(r1) !== bytesToHex(r2);

    return {
      validCount: bundle.valid.cases.length,
      rejectPayloadCount: bundle.rejectPayload.cases.length,
      rejectFamilyCount: bundle.rejectFamily.cases.length,
      rejectTextCount: bundle.rejectText.cases.length,
      mistypeTotal,
      paymentRefCount: bundle.paymentRef.cases.length,
      markedGroupCount: bundle.markedGroup.cases.length,
      hmacNonceCount: bundle.hmacNonce.cases.length,
      randomNoncesDistinct,
    };
  }, vectors);

  expect(summary.validCount).toBe(vectors.valid.cases.length);
  expect(summary.rejectPayloadCount).toBe(vectors.rejectPayload.cases.length);
  expect(summary.rejectFamilyCount).toBe(vectors.rejectFamily.cases.length);
  expect(summary.rejectTextCount).toBe(vectors.rejectText.cases.length);
  expect(summary.mistypeTotal).toBe(42_501);
  expect(summary.paymentRefCount).toBe(vectors.paymentRef.cases.length);
  expect(summary.markedGroupCount).toBe(vectors.markedGroup.cases.length);
  expect(summary.hmacNonceCount).toBe(vectors.hmacNonce.cases.length);
  expect(summary.randomNoncesDistinct).toBe(true);
});
