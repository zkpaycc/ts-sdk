import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WebhookVerificationError, verifyWebhook } from '../../src/webhooks.js';

interface WebhookVectorCase {
  readonly name: string;
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly signers: readonly string[];
  readonly nowSeconds: number;
  readonly expectedPaymentId: string;
  readonly pinnedDestinations: Readonly<Record<string, readonly string[]>>;
  readonly expect:
    | { readonly valid: true; readonly signer: string }
    | { readonly valid: false; readonly code: string };
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, '..', '..', '..', '..');

function resolveVectorsDir(): string {
  const fromEnv = process.env['ZKPAY_SPEC_VECTORS_DIR'];
  if (fromEnv !== undefined && fromEnv.length > 0) {
    return path.join(fromEnv, 'webhooks');
  }
  return path.join(REPO_ROOT, 'spec-vectors', 'webhooks');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

describe('spec webhook golden vectors (WH-06)', () => {
  it('verifies every case in conformance.json with exact signer or error code', async () => {
    const file = path.join(resolveVectorsDir(), 'conformance.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      readonly fileVersion: number;
      readonly cases: readonly WebhookVectorCase[];
    };
    expect(doc.fileVersion).toBe(1);
    expect(doc.cases.length).toBeGreaterThanOrEqual(13);

    for (const c of doc.cases) {
      const pinned: Record<string, Uint8Array[]> = {};
      for (const [family, hexList] of Object.entries(c.pinnedDestinations)) {
        pinned[family] = hexList.map(hexToBytes);
      }
      const opts = {
        signers: c.signers,
        nowSeconds: c.nowSeconds,
        isMyPayment: (id: string) => id === c.expectedPaymentId,
        pinnedDestinations: pinned,
      };
      if (c.expect.valid) {
        const res = await verifyWebhook(c.rawBody, c.headers, opts);
        expect(res.signer, c.name).toBe(c.expect.signer);
      } else {
        await expect(verifyWebhook(c.rawBody, c.headers, opts), c.name).rejects.toMatchObject({
          name: WebhookVerificationError.name,
          code: c.expect.code,
        });
      }
    }
  });
});
