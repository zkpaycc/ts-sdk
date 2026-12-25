import { describe, expect, it } from 'vitest';
import { eip155Adapter } from './evm/index.js';
import { decodeId } from '@zkpay/core';
import {
  TEST_WEBHOOK_SIGNER,
  createWebhookFixtures,
  signTestEvent,
} from './testing.js';
import { WebhookVerificationError, verifyWebhook } from './webhooks.js';

describe('@zkpay/sdk/testing webhook fixtures and signTestEvent (WH-06)', () => {
  it('signs custom events and verifies all 8 WH-06 fixture scenarios cleanly', async () => {
    const suite = await createWebhookFixtures();
    const baseOpts = {
      signers: [TEST_WEBHOOK_SIGNER],
      nowSeconds: suite.timestamp,
      pinnedDestinations: { eip155: suite.pinnedDestination },
      isMyPayment: (id: string) => id === suite.paymentId,
    };

    const [r1, r2] = suite.replay;
    const v1 = await verifyWebhook(r1.rawBody, r1.headers, baseOpts);
    const v2 = await verifyWebhook(r2.rawBody, r2.headers, { ...baseOpts, nowSeconds: suite.timestamp + 30 });
    expect(v1.webhookId).toBe(v2.webhookId);
    expect(v1.signer).toBe(TEST_WEBHOOK_SIGNER);

    const newer = await verifyWebhook(
      suite.outOfOrderSequence.newer.rawBody,
      suite.outOfOrderSequence.newer.headers,
      baseOpts,
    );
    const older = await verifyWebhook(
      suite.outOfOrderSequence.older.rawBody,
      suite.outOfOrderSequence.older.headers,
      baseOpts,
    );
    expect(newer.event.data.payment?.sequence).toBeGreaterThan(
      older.event.data.payment?.sequence ?? 0,
    );

    const underpaid = await verifyWebhook(suite.underpaid.rawBody, suite.underpaid.headers, baseOpts);
    expect(underpaid.event.data.payment?.status).toBe('partial');

    const twoTx = await verifyWebhook(
      suite.twoTransfersInOneTx.rawBody,
      suite.twoTransfersInOneTx.headers,
      baseOpts,
    );
    expect((twoTx.event.data.payment?.['transfers'] as unknown[]).length).toBe(2);

    const wrongAsset = await verifyWebhook(suite.wrongAsset.rawBody, suite.wrongAsset.headers, baseOpts);
    expect(wrongAsset.event.type).toBe('payment.exception');

    const wrongNet = await verifyWebhook(suite.wrongNetwork.rawBody, suite.wrongNetwork.headers, baseOpts);
    expect(wrongNet.event.type).toBe('payment.exception');

    await expect(
      verifyWebhook(suite.foreignDestination.rawBody, suite.foreignDestination.headers, {
        ...baseOpts,
        isMyPayment: (id: string) => id === suite.foreignDestination.event.data.payment?.id,
      }),
    ).rejects.toMatchObject({
      name: WebhookVerificationError.name,
      code: 'destination_not_pinned',
    });

    const foreignAnchorVerified = await verifyWebhook(
      suite.foreignAnchor.rawBody,
      suite.foreignAnchor.headers,
      {
        ...baseOpts,
        isMyPayment: (id: string) => id === suite.foreignAnchor.event.data.payment?.id,
      },
    );
    const decodedForeignAnchor = decodeId(foreignAnchorVerified.event.data.payment?.id ?? '');
    const anchorCheck = await eip155Adapter.checkAnchor(decodedForeignAnchor);
    expect(anchorCheck.status).toBe('unsupported');

    const ping = await signTestEvent(
      {
        object: 'event',
        id: 'evt_01KDSYWEJRNZNVM0JSY01JJQ99',
        type: 'webhook.ping',
        version: 2,
        created_at: '2025-12-31T10:22:31Z',
        data: { merchant_id: 'mer_test' },
      },
      { timestamp: suite.timestamp },
    );
    const verifiedPing = await verifyWebhook(ping.rawBody, ping.headers, {
      signers: [TEST_WEBHOOK_SIGNER],
      nowSeconds: suite.timestamp,
      pinnedDestinations: {},
      expectedMerchantId: 'mer_test',
    });
    expect(verifiedPing.event.type).toBe('webhook.ping');
  });
});
