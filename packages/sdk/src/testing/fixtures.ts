import { decodeId, encodeId } from '@zkpay/core';
import { mintId } from '../payment-ids.js';
import type { WebhookEvent } from '../webhook/event.js';
import {
  AMOUNT,
  NETWORK,
  forward,
  pay,
  payAnotherToken,
  payOnAnotherNetwork,
  payTwiceInOneTx,
  toPaidPayment,
  toUtcTime,
  underpay,
  type Scene,
} from './events.js';
import { signTestEvent, type SignedTestWebhook } from './sign.js';

export interface CreateWebhookFixturesOptions {
  /** Your EVM wallet, as in `destinations.evm`. */
  readonly destination?: string;
  /** Unix seconds. Defaults to now. */
  readonly timestamp?: number;
  /** Signs with this key instead of the one of `TEST_WEBHOOK_SIGNER`. */
  readonly privateKeyHex?: string;
}

/** Signed events about one payment of 100 USDC on Base Sepolia. */
export interface WebhookFixtureSuite {
  /** `isMyPayment` has to return `true` for this one. */
  readonly paymentId: string;
  readonly pinnedDestination: Uint8Array;
  readonly timestamp: number;
  /** The same event twice. Ship once. */
  readonly replay: readonly [SignedTestWebhook, SignedTestWebhook];
  /** Two events that can arrive the wrong way round. The higher `sequence` is the newer state. */
  readonly outOfOrderSequence: {
    readonly newer: SignedTestWebhook;
    readonly older: SignedTestWebhook;
  };
  /** 40 of the 100 USDC arrived. */
  readonly underpaid: SignedTestWebhook;
  readonly twoTransfersInOneTx: SignedTestWebhook;
  readonly wrongAsset: SignedTestWebhook;
  readonly wrongNetwork: SignedTestWebhook;
  /** About a payment to someone else's wallet, which `verifyWebhook` refuses. */
  readonly foreignDestination: SignedTestWebhook;
  /** About a payment through a contract that is not zkpay's, which `createZkpay` refuses. */
  readonly foreignAnchor: SignedTestWebhook;
}

const DEFAULT_WALLET = `0x${'11'.repeat(20)}`;
const FOREIGN_WALLET = `0x${'99'.repeat(20)}`;
const FOREIGN_CONTRACT = new Uint8Array(20).fill(0xdd);
const REDELIVERY_SECONDS = 30;

async function createScene(destination: string, time: string): Promise<Scene> {
  const { id, deposit } = await mintId(
    { network: NETWORK, asset: 'USDC', amount: AMOUNT },
    { destination },
  );
  return { payment: toPaidPayment(id, deposit.address, time), time };
}

/** The same payment through another contract. Only that contract knows its address. */
function useForeignContract({ payment, time }: Scene): Scene {
  const id = encodeId({ ...decodeId(payment.id).fields, anchor: FOREIGN_CONTRACT });
  return { payment: toPaidPayment(id, payment.deposit_address, time), time };
}

export async function createWebhookFixtures(
  options: CreateWebhookFixturesOptions = {},
): Promise<WebhookFixtureSuite> {
  const {
    destination = DEFAULT_WALLET,
    timestamp = Math.floor(Date.now() / 1000),
    ...signing
  } = options;
  const time = toUtcTime(timestamp);
  const own = await createScene(destination, time);
  const foreign = await createScene(FOREIGN_WALLET, time);
  const sign = (event: WebhookEvent, at = timestamp): Promise<SignedTestWebhook> =>
    signTestEvent(event, { ...signing, timestamp: at });
  const paid = pay(own, 1);

  return {
    paymentId: own.payment.id,
    pinnedDestination: decodeId(own.payment.id).fields.destination,
    timestamp,
    replay: [await sign(paid), await sign(paid, timestamp + REDELIVERY_SECONDS)],
    outOfOrderSequence: { newer: await sign(forward(own, 2)), older: await sign(underpay(own, 3)) },
    underpaid: await sign(underpay(own, 4)),
    twoTransfersInOneTx: await sign(payTwiceInOneTx(own, 5)),
    wrongAsset: await sign(payAnotherToken(own, 6)),
    wrongNetwork: await sign(payOnAnotherNetwork(own, 7)),
    foreignDestination: await sign(pay(foreign, 8)),
    foreignAnchor: await sign(pay(useForeignContract(own), 9)),
  };
}
