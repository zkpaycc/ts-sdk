import { toCaip2, type DecodedId, type Deposit, type PaymentRequest } from '@zkpay/core';
import { formatEip55Address } from './address.js';

const EIP155 = 'eip155:';

/** An ERC-681 link. For a token it targets the token, so only `address` names the deposit. */
export function toPaymentRequest(
  { fields, terms }: DecodedId,
  { address }: Deposit,
): PaymentRequest {
  const chain = toCaip2('eip155', fields.networkRef)?.slice(EIP155.length);
  if (chain === undefined) return { kind: 'address', address };
  const amount = terms.amount?.toString(10);
  if (terms.asset === undefined) {
    const value = amount === undefined ? '' : `?value=${amount}`;
    return { kind: 'uri', uri: `ethereum:${address}@${chain}${value}`, address };
  }
  const token = formatEip55Address(terms.asset);
  const value = amount === undefined ? '' : `&uint256=${amount}`;
  const uri = `ethereum:${token}@${chain}/transfer?address=${address}${value}`;
  return { kind: 'uri', uri, address };
}
