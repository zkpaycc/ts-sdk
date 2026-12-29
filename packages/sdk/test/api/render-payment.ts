import { decodeId, digest, digestHex, paymentRef, toCaip19, toCaip2 } from '@zkpay/core';
import { SUI_NETWORK_REF_MAP } from '@zkpay/registry';
import { formatEip55Address } from '../../src/evm/index.js';
import type { Payment } from '../../src/index.js';
import { formatSolanaAddress } from '../../src/solana/index.js';
import { formatSuiAddress } from '../../src/sui/index.js';

const FORMAT_ADDRESS: Readonly<Record<string, (address: Uint8Array) => string>> = {
  eip155: formatEip55Address,
  solana: formatSolanaAddress,
  sui: formatSuiAddress,
};

/** A new payment as the API returns it, with everything that the id fixes read from the id. */
export function renderPayment(
  id: string,
  depositAddress: string,
  change: Partial<Payment> = {},
): Payment {
  const { familyName = '', fields, terms, payload } = decodeId(id);
  const formatAddress = FORMAT_ADDRESS[familyName];
  const network = toCaip2(fields.family, fields.networkRef, SUI_NETWORK_REF_MAP);
  const asset = toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP);
  if (formatAddress === undefined || network === undefined || asset === undefined) {
    throw new Error(`The API takes no payments on ${familyName}`);
  }
  return {
    id,
    digest: digestHex(payload),
    ref: paymentRef(digest(payload)),
    scheme: `${familyName}/${String(fields.scheme)}`,
    network,
    anchor: `${network}:${formatAddress(fields.anchor)}`,
    destination: `${network}:${formatAddress(fields.destination)}`,
    deposit_address: depositAddress,
    asset,
    amount: terms.amount?.toString() ?? null,
    quote_expiry:
      terms.quoteExpiry === undefined
        ? null
        : new Date(Number(terms.quoteExpiry) * 1000).toISOString().replace('.000Z', 'Z'),
    kind: terms.amount === undefined ? 'per_customer' : 'single',
    livemode: false,
    status: 'waiting',
    amount_status: 'waiting',
    settlement_status: 'none',
    destination_retired_at: null,
    tolerance_bps: 100,
    received: { confirmed: '0', pending: '0' },
    transfers: [],
    settlements: [],
    exceptions: [],
    metadata: {},
    redirect_url: null,
    cancel_url: null,
    return_on: 'confirmed',
    auto_redirect_seconds: 5,
    checkout_url: `https://pay.zkpay.cc/p/${id}`,
    created_at: '2026-12-25T10:00:00Z',
    sequence: 0,
    ...change,
  };
}
