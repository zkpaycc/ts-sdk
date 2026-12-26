import { hexToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { readVectorSuite } from '../../../../tools/spec-vectors.js';
import { verifyWebhook } from '../../src/webhooks.js';

interface WebhookVector {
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

const { cases } = readVectorSuite('webhooks').get('conformance.json') as {
  readonly cases: readonly WebhookVector[];
};

describe('the webhook vectors of the spec', () => {
  it.each(cases)('$name', async (vector) => {
    const { rawBody, headers, signers, nowSeconds, expectedPaymentId } = vector;
    const pinnedDestinations = Object.fromEntries(
      Object.entries(vector.pinnedDestinations).map(([family, wallets]) => [
        family,
        wallets.map(hexToBytes),
      ]),
    );
    const verified = verifyWebhook(rawBody, headers, {
      signers,
      nowSeconds,
      pinnedDestinations,
      isMyPayment: (id) => id === expectedPaymentId,
    });
    await (vector.expect.valid
      ? expect(verified).resolves.toMatchObject({ signer: vector.expect.signer })
      : expect(verified).rejects.toMatchObject({
          name: 'WebhookVerificationError',
          code: vector.expect.code,
        }));
  });
});
