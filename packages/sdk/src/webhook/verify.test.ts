import { IdError, decodeId } from '@zkpay/core';
import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { describe, expect, it, vi } from 'vitest';
import {
  GOLDEN,
  GOLDEN_ID,
  OTHER_KEY,
  signDelivery,
  type Delivery,
} from '../../test/webhook-delivery.js';
import { verifyDelivery, type VerifiedWebhook, type WebhookChecks } from './verify.js';

const SIGNER = GOLDEN.signers[0] ?? '';
const NOW = GOLDEN.nowSeconds;
const isMyPayment = (id: string): boolean => id === GOLDEN.expectedPaymentId;
const checkPayment = (payment: { readonly id: string }) => decodeId(payment.id);

function verify(
  { rawBody, headers }: Delivery = GOLDEN,
  checks: WebhookChecks = {},
): Promise<VerifiedWebhook> {
  return verifyDelivery(
    rawBody,
    headers,
    { isMyPayment, nowSeconds: NOW, ...checks },
    { signers: new Set([SIGNER]), registry: createRegistryClient(getSnapshot()), checkPayment },
  );
}

function withSignature(change: (signature: string) => string): Delivery {
  const { rawBody, headers } = GOLDEN;
  const signature = change(headers['webhook-signature'] ?? '');
  return { rawBody, headers: { ...headers, 'webhook-signature': signature } };
}

const PING = {
  object: 'event',
  id: 'evt_ping',
  type: 'webhook.ping',
  version: 2,
  created_at: '2025-12-31T10:22:31Z',
  data: { merchant_id: 'mer_1' },
};
const signPing = (change: object = {}): Promise<Delivery> =>
  signDelivery(JSON.stringify({ ...PING, ...change }), { id: PING.id });

describe('verifyDelivery', () => {
  it('returns the event, its id, its time, who signed it and the decoded payment id', async () => {
    const { event, ...rest } = await verify();

    expect(event).toEqual(JSON.parse(GOLDEN.rawBody));
    expect(rest).toEqual({
      webhookId: GOLDEN_ID,
      timestamp: NOW,
      signer: SIGNER,
      decodedId: decodeId(GOLDEN.expectedPaymentId),
    });
  });

  it('takes the body as bytes too', async () => {
    const rawBody = new TextEncoder().encode(GOLDEN.rawBody);

    await expect(verify({ ...GOLDEN, rawBody })).resolves.toMatchObject({ webhookId: GOLDEN_ID });
    await expect(verify({ ...GOLDEN, rawBody: Buffer.from(rawBody) })).resolves.toMatchObject({
      webhookId: GOLDEN_ID,
    });
  });

  it('refuses a body that was parsed already', async () => {
    const rawBody = JSON.parse(GOLDEN.rawBody) as string;

    await expect(verify({ ...GOLDEN, rawBody })).rejects.toMatchObject({
      name: 'SdkConfigError',
      message: 'rawBody must be the exact text or bytes you received, not a parsed object',
    });
  });

  describe('the signature', () => {
    it.each([
      ['one changed character', (body: string) => body.replace('"cart":"4411"', '"cart":"4412"')],
      ['another layout', (body: string) => JSON.stringify(JSON.parse(body), null, 2)],
    ])('does not fit a body with %s', async (_label, change) => {
      const rawBody = change(GOLDEN.rawBody);

      await expect(verify({ ...GOLDEN, rawBody })).rejects.toMatchObject({ code: 'bad_signature' });
    });

    it('counts only from a zkpay key, whatever address the entry names', async () => {
      const { rawBody, headers } = await signDelivery(GOLDEN.rawBody, { key: OTHER_KEY });
      const [scheme, , signature] = (headers['webhook-signature'] ?? '').split(',');
      const spoofed = [scheme, SIGNER, signature].join(',');

      await expect(
        verify({ rawBody, headers: { ...headers, 'webhook-signature': spoofed } }),
      ).rejects.toMatchObject({ code: 'bad_signature' });
    });

    it('is found next to ones of other keys and schemes', async () => {
      const other = `eip712v2,${SIGNER},0x${'11'.repeat(65)}`;

      await expect(
        verify(withSignature((own) => `${other}  eip712v1,broken ${own}`)),
      ).resolves.toMatchObject({ signer: SIGNER });
    });

    it.each([
      ['another scheme', (own: string) => own.replace('eip712v1', 'eip712v2')],
      ['a fourth part', (own: string) => `${own},extra`],
      ['no signature part', () => 'eip712v1'],
    ])('is refused with %s', async (_label, change) => {
      await expect(verify(withSignature(change))).rejects.toMatchObject({ code: 'bad_signature' });
    });
  });

  describe('the age', () => {
    it.each([300, -300])('can be %s seconds', async (age) => {
      await expect(verify(GOLDEN, { nowSeconds: NOW + age })).resolves.toBeDefined();
    });

    it.each([301, -301])('cannot be %s seconds', async (age) => {
      await expect(verify(GOLDEN, { nowSeconds: NOW + age })).rejects.toMatchObject({
        code: 'stale_timestamp',
      });
    });

    it('goes by maxAgeSeconds', async () => {
      const nowSeconds = NOW + 10;

      await expect(verify(GOLDEN, { nowSeconds, maxAgeSeconds: 10 })).resolves.toBeDefined();
      await expect(verify(GOLDEN, { nowSeconds, maxAgeSeconds: 9 })).rejects.toMatchObject({
        code: 'stale_timestamp',
      });
    });

    it.each<WebhookChecks>([
      { maxAgeSeconds: Number.NaN },
      { maxAgeSeconds: -1 },
      { maxAgeSeconds: '300' as unknown as number },
      { nowSeconds: Number.NaN },
    ])('is never skipped because of %j', async (checks) => {
      await expect(verify(GOLDEN, checks)).rejects.toMatchObject({ name: 'SdkConfigError' });
    });

    it('is measured from now', async () => {
      const { rawBody, headers } = GOLDEN;
      const verifier = {
        signers: new Set([SIGNER]),
        registry: createRegistryClient(getSnapshot()),
        checkPayment,
      };

      await expect(
        verifyDelivery(rawBody, headers, { isMyPayment }, verifier),
      ).rejects.toMatchObject({ code: 'stale_timestamp' });
    });
  });

  describe('a payment event', () => {
    it('can wait for the answer of a database', async () => {
      const lookup = (id: string): Promise<boolean> => Promise.resolve(isMyPayment(id));

      await expect(verify(GOLDEN, { isMyPayment: lookup })).resolves.toBeDefined();
    });

    it.each([false, undefined, null, [], {}, 'yes', 1])(
      'is refused when isMyPayment answers %j',
      async (answer) => {
        const checks = { isMyPayment: () => answer as boolean };

        await expect(verify(GOLDEN, checks)).rejects.toMatchObject({ code: 'payment_id_mismatch' });
      },
    );

    it('is refused without isMyPayment, and the error says so', async () => {
      const { rawBody, headers } = GOLDEN;
      const verifier = {
        signers: new Set([SIGNER]),
        registry: createRegistryClient(getSnapshot()),
        checkPayment,
      };

      await expect(
        verifyDelivery(rawBody, headers, { nowSeconds: NOW }, verifier),
      ).rejects.toMatchObject({
        code: 'payment_id_mismatch',
        message: 'verifyWebhook needs isMyPayment for payment events',
      });
    });

    it.each([{}, { payment: {} }, { payment: { id: 1 } }])(
      'is refused without a payment id: %j',
      async (data) => {
        const delivery = await signPing({ type: 'payment.seen', data });

        await expect(verify(delivery, { isMyPayment: () => true })).rejects.toMatchObject({
          code: 'payment_id_mismatch',
        });
      },
    );

    it('does not reach isMyPayment before the signature is checked', async () => {
      const asked = vi.fn(() => true);

      await expect(
        verify(withSignature(() => 'eip712v1'), { isMyPayment: asked }),
      ).rejects.toMatchObject({ code: 'bad_signature' });
      expect(asked).not.toHaveBeenCalled();
    });

    it('is compared with the expected terms', async () => {
      await expect(verify(GOLDEN, { expected: { amount: '1' } })).rejects.toMatchObject({
        code: 'terms_mismatch',
      });
    });

    it('fails with the error of the payment check', async () => {
      const delivery = await signPing({ type: 'payment.seen', data: { payment: { id: 'x' } } });

      await expect(verify(delivery, { isMyPayment: () => true })).rejects.toBeInstanceOf(IdError);
    });
  });

  describe('an event without a payment', () => {
    it('is accepted for the own account', async () => {
      const { event, decodedId } = await verify(await signPing(), { expectedMerchantId: 'mer_1' });

      expect(event.type).toBe('webhook.ping');
      expect(decodedId).toBeUndefined();
    });

    it.each([{ expectedMerchantId: 'mer_2' }, {}])(
      'is refused with %j',
      async (checks) => {
        await expect(verify(await signPing(), checks)).rejects.toMatchObject({
          code: 'merchant_mismatch',
        });
      },
    );

    it('throws SdkConfigError when expectedMerchantId is empty', async () => {
      await expect(verify(await signPing(), { expectedMerchantId: '' })).rejects.toMatchObject({
        name: 'SdkConfigError',
        message: 'expectedMerchantId cannot be empty',
      });
    });

    it('is refused when it names no account', async () => {
      const delivery = await signPing({ data: {} });

      await expect(verify(delivery)).rejects.toMatchObject({ code: 'merchant_mismatch' });
    });
  });
});
