import { NETWORKS } from '@zkpay/registry';
import {
  createZkpay,
  type CreatePaymentIdParams,
  type MintedId,
  type Payment,
  type PaymentTransfer,
} from '@zkpay/sdk';
import { renderPayment } from '../../sdk/test/api/render-payment.js';
import { WALLETS } from '../../sdk/test/merchant.js';

const NETWORK = NETWORKS.BASE_SEPOLIA;
const USDC = `${NETWORK}/erc20:0x036CbD53842c5426634e7929541eC2318f3dCF7e`;

const zkpay = createZkpay();

export function mint(changes: Partial<CreatePaymentIdParams> = {}): Promise<MintedId> {
  return zkpay.createPaymentId({
    network: 'base-sepolia',
    asset: 'USDC',
    destination: WALLETS.evm,
    ...changes,
  });
}

export function toPayment({ id, deposit }: MintedId, changes: Partial<Payment> = {}): Payment {
  return renderPayment(id, deposit.address, changes);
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
