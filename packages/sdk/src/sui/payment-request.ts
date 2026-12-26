import { digest, type DecodedId, type Deposit, type PaymentRequest } from '@zkpay/core';
import { bytesToHex } from '@zkpay/core/bytes';
import { decodeSuiAssetCoinType } from './coin-type.js';

/** A wallet wants a UUID here. The start of the digest gives the same one for the same payment. */
function toNonce(idDigest: Uint8Array): string {
  const digits = bytesToHex(idDigest.subarray(0, 16));
  return digits.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

/** A `sui:pay` link has to name an amount. */
export function toPaymentRequest({ terms, payload }: DecodedId, { address }: Deposit): PaymentRequest {
  if (terms.amount === undefined) return { kind: 'address', address };
  const params = new URLSearchParams({
    receiver: address,
    amount: terms.amount.toString(10),
    coinType: decodeSuiAssetCoinType(terms.asset),
    nonce: toNonce(digest(payload)),
  });
  return { kind: 'uri', uri: `sui:pay?${params.toString()}`, address };
}
