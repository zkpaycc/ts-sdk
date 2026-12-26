import { digest, type DecodedId, type Deposit, type PaymentRequest } from '@zkpay/core';
import { formatSolanaAddress } from './address.js';
import { decodeSolanaAssetTerm } from './asset-term.js';

export interface SolanaPaymentRequestOptions {
  readonly ataExists?: boolean;
  readonly walletSupportsOffCurveTransferRequest?: boolean;
  readonly displayAmount?: string;
}

const NATIVE_RENT_NOTE =
  'When empty, a Solana deposit needs at least the 0-byte rent minimum (about 0.00033 SOL) to receive native SOL.';

/** Gives a Solana Pay link only when both options say that the wallet can pay it. */
export function buildSolanaPaymentRequest(
  id: DecodedId,
  { address }: Deposit,
  options: SolanaPaymentRequestOptions = {},
): PaymentRequest {
  const { asset } = id.terms;
  if (options.ataExists !== true || options.walletSupportsOffCurveTransferRequest !== true) {
    return asset === undefined
      ? { kind: 'address', address, note: NATIVE_RENT_NOTE }
      : { kind: 'address', address };
  }
  const params = new URLSearchParams({
    ...(options.displayAmount === undefined ? {} : { amount: options.displayAmount }),
    ...(asset === undefined ? {} : { 'spl-token': decodeSolanaAssetTerm(asset).mint }),
    reference: formatSolanaAddress(digest(id.payload)),
  });
  return { kind: 'uri', uri: `solana:${address}?${params.toString()}`, address };
}
