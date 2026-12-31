import { readFileSync } from 'node:fs';
import { FAMILY_CODES, decodeId, encodeId } from '@zkpay/core';
import { utf8ToBytes } from '@zkpay/core/bytes';
import { NETWORKS, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET } from '../test/merchant.js';
import { GOLDEN, GOLDEN_ID, signDelivery, type Delivery } from '../test/webhook-delivery.js';
import type { Payment } from './index.js';
import { verifyWebhook, type VerifiedWebhook, type VerifyWebhookOptions } from './webhooks.js';

const PAYMENTS = JSON.parse(
  readFileSync(new URL('../test/api/payments.json', import.meta.url), 'utf8'),
) as readonly Payment[];

function verify(
  { rawBody, headers }: Delivery = GOLDEN,
  options: Partial<VerifyWebhookOptions> = {},
): Promise<VerifiedWebhook> {
  return verifyWebhook(rawBody, headers, {
    isMyPayment: () => true,
    signers: GOLDEN.signers,
    nowSeconds: GOLDEN.nowSeconds,
    ...options,
  });
}

function signPayment(payment: object): Promise<Delivery> {
  const event = { object: 'event', id: GOLDEN_ID, type: 'payment.seen', data: { payment } };
  return signDelivery(JSON.stringify(event));
}

describe('verifyWebhook', () => {
  it('verifies the documented example', async () => {
    await expect(verify()).resolves.toMatchObject({
      webhookId: GOLDEN_ID,
      signer: GOLDEN.signers[0],
      event: { data: { payment: { id: GOLDEN.expectedPaymentId, sequence: 3 } } },
    });
  });

  it.each(PAYMENTS)('verifies a payment in $asset without a chain adapter', async (payment) => {
    const { familyName = '' } = decodeId(payment.id);

    await expect(verify(await signPayment(payment))).resolves.toMatchObject({
      decodedId: { familyName },
    });
  });

  const { data } = JSON.parse(GOLDEN.rawBody) as { data: { payment: Payment } };

  it.each<[keyof Payment, unknown]>([
    ['digest', '0'.repeat(64)],
    ['ref', 'AAAAA-AAAAA'],
    ['scheme', 'eip155/2'],
    ['network', 'eip155:1'],
    ['anchor', `eip155:8453:${FOREIGN_WALLET}`],
    ['destination', `eip155:8453:${FOREIGN_WALLET}`],
    ['asset', 'eip155:8453/slip44:60'],
    ['amount', '999999999'],
    ['quote_expiry', null],
  ])('refuses a payment with another %s than its id says', async (field, value) => {
    const delivery = await signPayment({ ...data.payment, [field]: value });

    await expect(verify(delivery)).rejects.toMatchObject({
      code: 'body_mismatch',
      message: `The payment's ${field} disagrees with its own id`,
    });
  });

  it('goes by the snapshot that it gets', async () => {
    const bundled = getSnapshot();
    const networks = bundled.networks.filter(({ caip2 }) => caip2 !== NETWORKS.SUI_TESTNET);
    const onSui = PAYMENTS.find(({ network }) => network === NETWORKS.SUI_TESTNET);
    const delivery = await signPayment(onSui ?? {});

    await expect(verify(delivery, { snapshot: bundled })).resolves.toBeDefined();
    await expect(verify(delivery, { snapshot: { ...bundled, networks } })).rejects.toMatchObject({
      message: "The payment's network disagrees with its own id",
    });
  });

  it('refuses a payment whose id is broken', async () => {
    const delivery = await signPayment({ ...data.payment, id: 'zkpay1nonsense' });

    await expect(verify(delivery)).rejects.toMatchObject({
      code: 'body_mismatch',
      message: expect.stringContaining('Not a payment id') as string,
    });
  });

  it('refuses a payment on chains whose addresses it cannot write', async () => {
    const { fields } = decodeId(GOLDEN.expectedPaymentId);
    const destination = utf8ToBytes('merchant.testnet');
    const id = encodeId({
      ...fields,
      family: FAMILY_CODES.near,
      networkRef: utf8ToBytes('testnet'),
      anchor: new Uint8Array(32).fill(1),
      destination,
      terms: [],
    });
    const delivery = await signPayment({ ...data.payment, id });

    await expect(verify(delivery)).rejects.toMatchObject({
      code: 'body_mismatch',
      message: expect.stringContaining('cannot check payments on near') as string,
    });
  });

  it('accepts only the keys of zkpay when no others are given', async () => {
    const { rawBody, headers } = GOLDEN;

    await expect(
      verifyWebhook(rawBody, headers, { isMyPayment: () => true, nowSeconds: GOLDEN.nowSeconds }),
    ).rejects.toMatchObject({ code: 'bad_signature' });
  });

  it.each<[string, Partial<VerifyWebhookOptions>]>([
    ['signers is empty', { signers: [] }],
    ['signers holds something that is not an address', { signers: ['0x123'] }],
    ['isMyPayments', { isMyPayments: () => true } as Partial<VerifyWebhookOptions>],
    [
      'expectedMerchantId is undefined',
      { expectedMerchantId: undefined } as unknown as Partial<VerifyWebhookOptions>,
    ],
    ['expectedMerchantId cannot be empty', { expectedMerchantId: '' }],
  ])('reports a mistake in the options: %s', async (message, options) => {
    await expect(verify(GOLDEN, options)).rejects.toMatchObject({
      name: 'SdkConfigError',
      message: expect.stringContaining(message) as string,
    });
  });
});
