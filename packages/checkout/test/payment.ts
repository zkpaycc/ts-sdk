import { decodeId, digest, digestHex, paymentRef } from '@zkpay/core';
import { NETWORKS } from '@zkpay/registry';
import { createZkpay, type PayerPayment, type PaymentTransfer } from '@zkpay/sdk';

export const WALLETS = {
  evm: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  solana: '7v91N7iZ9mNicL8WfG6cgSCKyRXydQjLh6UYBWwm6y1Q',
  sui: '0x5ff2c3a1c7f0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f6071829aa',
} as const;

export const FOREIGN_WALLET = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

const NETWORK = NETWORKS.BASE_SEPOLIA;
export const USDC = `${NETWORK}/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e`;

const zkpay = createZkpay();

export function mint(network = 'base-sepolia', destination: string = WALLETS.evm, amount?: string) {
  return zkpay.createPaymentId({
    network,
    asset: 'USDC',
    destination,
    ...(amount === undefined ? {} : { amount }),
  });
}

/** The answer of the API about a payment on Base Sepolia. */
export function toPayment(
  { id, deposit }: Awaited<ReturnType<typeof mint>>,
  changes: Partial<PayerPayment> = {},
): PayerPayment {
  const { payload, fields, terms } = decodeId(id);
  const anchor = Array.from(fields.anchor, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return {
    id,
    digest: digestHex(payload),
    ref: paymentRef(digest(payload)),
    scheme: 'eip155/1',
    network: NETWORK,
    anchor: `${NETWORK}:0x${anchor}`,
    destination: `${NETWORK}:${WALLETS.evm}`,
    deposit_address: deposit.address,
    asset: USDC,
    amount: terms.amount?.toString() ?? null,
    quote_expiry: null,
    kind: terms.amount === undefined ? 'per_customer' : 'single',
    livemode: false,
    status: 'waiting',
    amount_status: 'waiting',
    settlement_status: 'waiting',
    destination_retired_at: null,
    tolerance_bps: 0,
    received: { confirmed: '0', pending: '0' },
    transfers: [],
    settlements: [],
    exceptions: [],
    metadata: {},
    redirect_url: null,
    created_at: '2027-01-01T00:00:00Z',
    sequence: 0,
    ...changes,
  };
}

export function toTransfer(changes: Partial<PaymentTransfer> = {}): PaymentTransfer {
  return {
    network: NETWORK,
    tx_hash: '0xaa',
    source: 'log:0',
    asset: USDC,
    amount: '10000000',
    from: null,
    status: 'detected',
    match: 'expected',
    block_number: '1',
    block_time: '2027-01-01T00:00:00Z',
    ...changes,
  };
}
