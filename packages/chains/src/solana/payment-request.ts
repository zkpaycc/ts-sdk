import { digest, type DecodedId, type Deposit, type PaymentRequest } from '@zkpay/core';
import { formatSolanaAddress } from './address.js';
import { decodeSolanaAssetTerm } from './asset-term.js';

export interface SolanaPaymentRequestOptions {
  readonly ataExists?: boolean;
  readonly walletSupportsOffCurveTransferRequest?: boolean;
  readonly displayAmount?: string;
}

export function buildSolanaPaymentRequest(
  id: DecodedId,
  { address }: Deposit,
  options: SolanaPaymentRequestOptions = {},
): PaymentRequest {
  const { asset } = id.terms;
  if (options.ataExists !== true || options.walletSupportsOffCurveTransferRequest !== true) {
    return { kind: 'address', address };
  }
  const params = new URLSearchParams({
    ...(options.displayAmount === undefined ? {} : { amount: options.displayAmount }),
    ...(asset === undefined ? {} : { 'spl-token': decodeSolanaAssetTerm(asset).mint }),
    reference: formatSolanaAddress(digest(id.payload)),
  });
  return { kind: 'uri', uri: `solana:${address}?${params.toString()}`, address };
}
