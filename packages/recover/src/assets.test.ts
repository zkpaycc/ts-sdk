import { createAdapterSet, decodeId } from '@zkpay/core';
import { createZkpay } from '@zkpay/sdk';
import { eip155Adapter } from '@zkpay/sdk/evm';
import { solanaAdapter } from '@zkpay/sdk/solana';
import { suiAdapter } from '@zkpay/sdk/sui';
import { describe, expect, it } from 'vitest';
import { resolveRecoverAssets } from './assets.js';
import { RecoverCliError } from './exit-codes.js';

const TOKEN = '0x4200000000000000000000000000000000000006';
const MINT = 'GthHv5Dkk15SvJVU1uPhChJDwSEQKpqkqzkgNouJQC2m';
const SOLANA_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';

describe('--asset with a CAIP-19 id', () => {
  const adapters = createAdapterSet([eip155Adapter, solanaAdapter, suiAdapter]);
  const zkpay = createZkpay({
    destinations: { evm: `0x${'11'.repeat(20)}`, solana: MINT, sui: `0x${'33'.repeat(32)}` },
  });

  const NATIVE: Readonly<Record<string, string>> = {
    'eip155:84532': 'slip44:60',
    [SOLANA_DEVNET]: 'slip44:501',
    'sui:testnet': 'slip44:784',
  };

  async function resolveOn(network: string, asset: string) {
    const { id } = await zkpay.createPaymentId({ network, asset: `${network}/${NATIVE[network] ?? ''}` });
    const decoded = decodeId(id);
    return resolveRecoverAssets(decoded, adapters.forId(decoded), [asset]);
  }

  it.each(Object.entries(NATIVE))("on %s, takes %s as the network's own coin", async (network, id) => {
    const [asset] = await resolveOn(network, `${network}/${id}`);

    expect(asset).toMatchObject({ caip19: `${network}/${id}`, raw: null });
  });

  it.each([
    ['eip155:84532', `erc20:${TOKEN}`],
    [SOLANA_DEVNET, `token:${MINT}`],
    [SOLANA_DEVNET, `token-2022:${MINT}`],
    ['sui:testnet', `coin:${encodeURIComponent(`0x${'ab'.repeat(32)}::meme::MEME`)}`],
  ])('on %s, takes the token %s', async (network, id) => {
    const [asset] = await resolveOn(network, `${network}/${id}`);

    expect(asset?.raw).toBeInstanceOf(Uint8Array);
  });

  it.each([
    ['eip155:84532', 'slip44:501'],
    ['eip155:84532', 'slip44:usdc'],
    ['eip155:84532', `erc721:${TOKEN}`],
    [SOLANA_DEVNET, 'slip44:60'],
    [SOLANA_DEVNET, `erc20:${MINT}`],
    ['sui:testnet', 'slip44:60'],
    ['sui:testnet', 'token:abc'],
    ['sui:testnet', 'coin:abc'],
  ])('on %s, refuses %s', async (network, id) => {
    await expect(resolveOn(network, `${network}/${id}`)).rejects.toBeInstanceOf(RecoverCliError);
  });
});
