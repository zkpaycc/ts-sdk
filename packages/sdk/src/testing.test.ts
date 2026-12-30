import { beforeAll, describe, expect, it } from 'vitest';
import { WALLETS } from '../test/merchant.js';
import { OTHER_KEY } from '../test/webhook-delivery.js';
import { createZkpay, isPaid, type VerifiedWebhook } from './index.js';
import {
  TEST_WEBHOOK_SIGNER,
  createWebhookFixtures,
  signTestEvent,
  type SignedTestWebhook,
  type WebhookFixtureSuite,
} from './testing.js';
import { verifyWebhook } from './webhooks.js';

const EVENT = {
  object: 'event',
  id: 'evt_1',
  type: 'webhook.ping',
  version: 2,
  created_at: '2025-12-31T10:22:31Z',
  data: { merchant_id: 'mer_1' },
};

describe('signTestEvent', () => {
  const verify = (
    { rawBody, headers }: SignedTestWebhook,
    signers = [TEST_WEBHOOK_SIGNER],
  ): Promise<VerifiedWebhook> =>
    verifyWebhook(rawBody, headers, {
      signers,
      expectedMerchantId: 'mer_1',
    });

  it('signs an event so that verifyWebhook accepts it', async () => {
    await expect(verify(await signTestEvent(EVENT))).resolves.toMatchObject({ event: EVENT });
  });

  it('signs with another key, and names its address', async () => {
    const signed = await signTestEvent(EVENT, { privateKeyHex: OTHER_KEY });

    expect(signed.signer).toBe('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    await expect(verify(signed, [signed.signer])).resolves.toMatchObject({ signer: signed.signer });
    await expect(verify(signed)).rejects.toMatchObject({ code: 'bad_signature' });
  });

  it('signs with several keys, as zkpay does while it changes its key', async () => {
    const signed = await signTestEvent(EVENT, { extraSigners: [OTHER_KEY] });

    await expect(verify(signed)).resolves.toMatchObject({ signer: TEST_WEBHOOK_SIGNER });
    await expect(verify(signed, ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8'])).resolves.toBeDefined();
  });

  it('signs for another time', async () => {
    const signed = await signTestEvent(EVENT, { timestamp: 1_600_000_000 });

    expect(signed.headers['webhook-timestamp']).toBe('1600000000');
    await expect(verify(signed)).rejects.toMatchObject({ code: 'stale_timestamp' });
  });
});

describe('createWebhookFixtures', () => {
  const zkpay = createZkpay({
    webhookSigners: [TEST_WEBHOOK_SIGNER],
  });
  let fixtures: WebhookFixtureSuite;

  beforeAll(async () => {
    fixtures = await createWebhookFixtures({ destination: WALLETS.evm });
  });

  const verify = ({ rawBody, headers }: SignedTestWebhook): Promise<VerifiedWebhook> =>
    zkpay.verifyWebhook(rawBody, headers, { isMyPayment: (id) => id === fixtures.paymentId });

  it('delivers one event twice under one id', async () => {
    const [first, second] = await Promise.all(fixtures.replay.map(verify));

    expect(second?.webhookId).toBe(first?.webhookId);
    expect(second?.timestamp).not.toBe(first?.timestamp);
    expect(isPaid(first?.event.data.payment ?? {})).toBe(true);
  });

  it('has a newer and an older event of one payment', async () => {
    const newer = await verify(fixtures.outOfOrderSequence.newer);
    const older = await verify(fixtures.outOfOrderSequence.older);

    expect(newer.event.type).toBe('payment.forwarded');
    expect(newer.event.data.payment?.sequence).toBeGreaterThan(
      older.event.data.payment?.sequence ?? Number.POSITIVE_INFINITY,
    );
  });

  it.each([
    ['underpaid', 'payment.partial', 'partial'],
    ['wrongAsset', 'payment.wrong_asset', 'wrong_asset'],
    ['wrongNetwork', 'payment.wrong_network', 'wrong_network'],
  ] as const)('has a payment that is %s', async (name, type, status) => {
    const { event } = await verify(fixtures[name]);

    expect(event).toMatchObject({ type, data: { payment: { amount_status: status } } });
    expect(isPaid(event.data.payment ?? {})).toBe(false);
  });

  it('has a payment in two transfers of one transaction', async () => {
    const { event } = await verify(fixtures.twoTransfersInOneTx);

    const transfers = event.data.payment?.transfers ?? [];
    expect(transfers).toHaveLength(2);
    expect(new Set(transfers.map(({ tx_hash: hash }) => hash)).size).toBe(1);
    expect(transfers.reduce((sum, { amount }) => sum + BigInt(amount), 0n)).toBe(100_000_000n);
  });

  it('has a foreignDestination refused by isMyPayment and by expected.destination', async () => {
    const { rawBody, headers } = fixtures.foreignDestination;

    await expect(verify(fixtures.foreignDestination)).rejects.toMatchObject({
      code: 'payment_id_mismatch',
    });
    await expect(
      zkpay.verifyWebhook(rawBody, headers, {
        isMyPayment: () => true,
        expected: { destination: WALLETS.evm },
      }),
    ).rejects.toMatchObject({ code: 'terms_mismatch' });
  });

  it('has a foreignAnchor that the client refuses', async () => {
    const { rawBody, headers } = fixtures.foreignAnchor;

    await expect(
      zkpay.verifyWebhook(rawBody, headers, { isMyPayment: () => true }),
    ).rejects.toMatchObject({ code: 'body_mismatch' });
  });

  it('works with the standalone verifier and its defaults', async () => {
    const { paymentId, replay } = await createWebhookFixtures();
    const [{ rawBody, headers }] = replay;

    await expect(
      verifyWebhook(rawBody, headers, {
        signers: [TEST_WEBHOOK_SIGNER],
        isMyPayment: (id) => id === paymentId,
        expected: { network: 'base-sepolia', asset: 'USDC', amount: '100000000' },
      }),
    ).resolves.toMatchObject({ signer: TEST_WEBHOOK_SIGNER });
  });
});
