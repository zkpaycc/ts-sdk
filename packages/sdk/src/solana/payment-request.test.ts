import { digest, parse } from '@zkpay/core';
import { describe, expect, it } from 'vitest';
import { USDC_MINT, makeSolanaId, tokenAsset } from '../../test/solana/payment.js';
import { formatSolanaAddress } from './address.js';
import { buildSolanaPaymentRequest } from './payment-request.js';

const raw = new Uint8Array(32).fill(0x77);
const DEPOSIT = { family: 'solana', scheme: 1, address: formatSolanaAddress(raw), raw, extras: {} };
const { address } = DEPOSIT;
const PAY_BY_LINK = { ataExists: true, walletSupportsOffCurveTransferRequest: true };

const coinId = makeSolanaId({ amount: 1_000_000n });
const asset = tokenAsset(USDC_MINT).raw ?? undefined;
const tokenId = makeSolanaId({ ...(asset && { asset }) });

describe('buildSolanaPaymentRequest', () => {
  it('warns that a first payment of SOL has to cover rent', () => {
    expect(buildSolanaPaymentRequest(coinId, DEPOSIT)).toEqual({
      kind: 'address',
      address,
      note: expect.stringContaining('rent minimum') as string,
    });
  });

  it('is the plain address for a token', () => {
    expect(buildSolanaPaymentRequest(tokenId, DEPOSIT)).toEqual({ kind: 'address', address });
  });

  it.each([
    ['the token account does not exist', { ...PAY_BY_LINK, ataExists: false }],
    [
      'the wallet cannot pay such an address',
      { ...PAY_BY_LINK, walletSupportsOffCurveTransferRequest: false },
    ],
  ])('is the plain address when %s', (_name, options) => {
    expect(buildSolanaPaymentRequest(tokenId, DEPOSIT, options).kind).toBe('address');
  });

  it('is a Solana Pay link that carries the digest as the reference', () => {
    const reference = formatSolanaAddress(digest(tokenId.payload));
    expect(
      buildSolanaPaymentRequest(tokenId, DEPOSIT, { ...PAY_BY_LINK, displayAmount: '12.5' }),
    ).toEqual({
      kind: 'uri',
      address,
      uri: `solana:${address}?amount=12.5&spl-token=${USDC_MINT}&reference=${reference}`,
    });
  });

  it('writes a link that pays the deposit address', () => {
    const request = buildSolanaPaymentRequest(tokenId, DEPOSIT, PAY_BY_LINK);
    expect(parse(request.kind === 'uri' ? request.uri : '')).toMatchObject({
      items: [{ kind: 'chainRequest', family: 'solana', address }],
    });
  });
});
