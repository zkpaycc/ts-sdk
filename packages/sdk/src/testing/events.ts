import { decodeId, digest, digestHex, paymentRef } from '@zkpay/core';
import { NETWORKS } from '@zkpay/registry';
import type { PaymentSettlement, PaymentTransfer, WebhookPayment } from '../api/types.js';
import { formatEip55Address } from '../evm/address.js';
import type { WebhookEvent } from '../webhook/event.js';

/** The payment that the events are about, as zkpay would render it once it is paid. */
export interface Scene {
  readonly payment: WebhookPayment;
  /** When everything happened, as a UTC time in whole seconds. */
  readonly time: string;
}

type PaymentChange = Partial<WebhookPayment>;
type TransferChange = Partial<PaymentTransfer>;

export const NETWORK = NETWORKS.BASE_SEPOLIA;
export const AMOUNT = '100000000';
const USDC = `${NETWORK}/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e`;
const WETH = `${NETWORK}/erc20:0x4200000000000000000000000000000000000006`;
const SEPOLIA_USDC = `${NETWORKS.SEPOLIA}/erc20:0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`;
const PAYER = `0x${'22'.repeat(20)}`;
const SWEEPER = `0x${'33'.repeat(20)}`;

export function toUtcTime(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace('.000Z', 'Z');
}

function toAccount(address: Uint8Array): string {
  return `${NETWORK}:${formatEip55Address(address)}`;
}

export function toPaidPayment(id: string, depositAddress: string, time: string): WebhookPayment {
  const { fields, payload } = decodeId(id);
  return {
    id,
    digest: digestHex(payload),
    ref: paymentRef(digest(payload)),
    scheme: 'eip155/1',
    network: NETWORK,
    anchor: toAccount(fields.anchor),
    destination: toAccount(fields.destination),
    deposit_address: depositAddress,
    asset: USDC,
    amount: AMOUNT,
    quote_expiry: null,
    kind: 'single',
    livemode: false,
    status: 'paid',
    amount_status: 'paid',
    settlement_status: 'none',
    destination_retired_at: null,
    tolerance_bps: 100,
    received: { confirmed: AMOUNT, pending: '0' },
    transfers: [toTransfer(time)],
    settlements: [],
    exceptions: [],
    metadata: {},
    redirect_url: null,
    created_at: time,
    sequence: 3,
  };
}

function toTransfer(time: string, change: TransferChange = {}): PaymentTransfer {
  return {
    network: NETWORK,
    tx_hash: `0x${'aa'.repeat(32)}`,
    source: 'log:4',
    asset: USDC,
    amount: AMOUNT,
    from: `${NETWORK}:${PAYER}`,
    status: 'confirmed',
    block_number: '40211455',
    block_time: time,
    match: 'expected',
    ...change,
  };
}

function toPayout(time: string): PaymentSettlement {
  return {
    network: NETWORK,
    tx_hash: `0x${'bb'.repeat(32)}`,
    asset: USDC,
    merchant_amount: '99500000',
    fee_amount: '500000',
    kind: 'swept',
    swept_by: `${NETWORK}:${SWEEPER}`,
    block_time: time,
  };
}

function toEvent(id: number, type: string, time: string, data: WebhookEvent['data']): WebhookEvent {
  return {
    object: 'event',
    id: `evt_01KDSYWEJRNZNVM0JSY01JJQ0${String(id)}`,
    type,
    version: 2,
    created_at: time,
    data,
  };
}

/** An event about the last of these transfers. */
function arrive(
  { payment, time }: Scene,
  id: number,
  type: string,
  changes: readonly [TransferChange, ...TransferChange[]],
  paymentChange: PaymentChange = {},
): WebhookEvent {
  const transfers = changes.map((change) => toTransfer(time, change));
  const transfer = transfers.at(-1) ?? toTransfer(time);
  return toEvent(id, type, time, {
    payment: { ...payment, transfers, ...paymentChange },
    transfer,
  });
}

export function pay(scene: Scene, id: number): WebhookEvent {
  return arrive(scene, id, 'payment.confirmed', [{}]);
}

export function payTwiceInOneTx(scene: Scene, id: number): WebhookEvent {
  const halves = [{ amount: '60000000' }, { amount: '40000000', source: 'log:9' }] as const;
  return arrive(scene, id, 'payment.confirmed', halves);
}

export function underpay(scene: Scene, id: number): WebhookEvent {
  const amount = '40000000';
  return arrive(scene, id, 'payment.partial', [{ amount }], {
    status: 'partial',
    amount_status: 'partial',
    received: { confirmed: amount, pending: '0' },
    sequence: 2,
  });
}

function payWrong(
  scene: Scene,
  id: number,
  match: 'wrong_asset' | 'wrong_network',
  change: TransferChange,
): WebhookEvent {
  return arrive(scene, id, `payment.${match}`, [{ ...change, match }], {
    status: match,
    amount_status: match,
    exceptions: [match],
    received: { confirmed: '0', pending: '0' },
    sequence: 1,
  });
}

export function payAnotherToken(scene: Scene, id: number): WebhookEvent {
  return payWrong(scene, id, 'wrong_asset', { asset: WETH, amount: '10000000000000000' });
}

export function payOnAnotherNetwork(scene: Scene, id: number): WebhookEvent {
  return payWrong(scene, id, 'wrong_network', {
    network: NETWORKS.SEPOLIA,
    asset: SEPOLIA_USDC,
    from: `${NETWORKS.SEPOLIA}:${PAYER}`,
  });
}

export function forward({ payment, time }: Scene, id: number): WebhookEvent {
  const settlement = toPayout(time);
  return toEvent(id, 'payment.forwarded', time, {
    payment: {
      ...payment,
      settlement_status: 'forwarded',
      settlements: [settlement],
      sequence: 4,
    },
    settlement,
  });
}
