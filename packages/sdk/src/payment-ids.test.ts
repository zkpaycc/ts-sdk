import { CORE_TERM_TAGS, decodeId, digest, digestHex, paymentRef, toCaip19 } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { activeAnchors, getSchemeDeployment, getSnapshot, NETWORKS, SUI_NETWORK_REF_MAP } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { WALLETS, withStatus } from '../test/merchant.js';
import { anchorFromRegistry } from './anchors.js';
import { DEFAULT_LAUNCH_ADAPTERS } from './chains.js';
import { mintId, type MintContext, type MintParams } from './payment-ids.js';

const USDC: MintParams = { network: 'base-sepolia', asset: 'USDC', amount: '25000000' };
const TO_MERCHANT: MintContext = { destination: WALLETS.evm };

describe('mintId', () => {
  it.each([
    ['base-sepolia', NETWORKS.BASE_SEPOLIA, 'eip155', WALLETS.evm],
    ['solana-devnet', NETWORKS.SOLANA_DEVNET, 'solana', WALLETS.solana],
    ['sui-testnet', NETWORKS.SUI_TESTNET, 'sui', WALLETS.sui],
  ])('fixes the terms of a payment on %s in its id', async (network, caip2, family, destination) => {
    const asset = 'USDC';
    const quoteExpiry = new Date('2036-01-31T12:00:00Z');

    const { id } = await mintId({ network, asset, amount: '25000000', quoteExpiry }, { destination });

    const { familyName, fields, terms } = decodeId(id);
    const adapter = DEFAULT_LAUNCH_ADAPTERS.find((known) => known.family === family);
    const deployment = getSchemeDeployment(caip2, `${family}/1`);
    const allowedAnchors = deployment === undefined ? [] : activeAnchors(deployment);
    expect({ familyName, scheme: fields.scheme }).toEqual({
      familyName: family,
      scheme: 1,
    });
    expect(allowedAnchors).toContain(adapter?.formatAddress(fields.anchor, fields.networkRef));
    expect(adapter?.formatAddress(fields.destination, fields.networkRef)).toBe(destination);
    expect(terms).toMatchObject({ amount: 25_000_000n, quoteExpiry: 2_085_393_600n });
    const caip19 = toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP);
    expect(caip19).toContain(`${caip2}/`);
  });

  it('returns the digest, the reference, the address and the checkout link of the id', async () => {
    const { id, ...minted } = await mintId(USDC, TO_MERCHANT);

    const decoded = decodeId(id);
    const adapter = DEFAULT_LAUNCH_ADAPTERS[0];
    const anchor = anchorFromRegistry(getSnapshot(), 'eip155', 1, NETWORKS.BASE_SEPOLIA);
    expect(minted).toEqual({
      digest: digestHex(decoded.payload),
      ref: paymentRef(digest(decoded.payload)),
      deposit: await adapter?.deriveDeposit(decoded, anchor),
      checkoutUrl: `https://pay.zkpay.cc/p/${id}`,
    });
  });

  it('never returns the same address twice', async () => {
    const minted = await Promise.all(Array.from({ length: 50 }, () => mintId(USDC, TO_MERCHANT)));

    expect(new Set(minted.map(({ deposit }) => deposit.address)).size).toBe(50);
  });

  it('leaves out the terms that were not given', async () => {
    const { id } = await mintId({ network: 'base-sepolia', asset: 'ETH' }, TO_MERCHANT);

    expect(decodeId(id).fields.terms).toEqual([]);
  });

  it('writes a token by its bytes', async () => {
    const { id } = await mintId({ network: 'base-sepolia', asset: 'USDC' }, TO_MERCHANT);

    expect(decodeId(id).fields.terms).toEqual([
      {
        tag: CORE_TERM_TAGS.asset,
        value: hexToBytes('036cbd53842c5426634e7929541ec2318f3dcf7e'),
      },
    ]);
  });

  it('takes the destination as bytes too', async () => {
    const { id } = await mintId(USDC, { destination: hexToBytes(WALLETS.evm) });

    expect(decodeId(id).fields.destination).toEqual(hexToBytes(WALLETS.evm));
  });

  it('links to another checkout', async () => {
    const checkoutOrigin = 'http://localhost:3000/';

    const { id, checkoutUrl } = await mintId(USDC, { ...TO_MERCHANT, checkoutOrigin });

    expect(checkoutUrl).toBe(`http://localhost:3000/p/${id}`);
  });

  it('works for a quote that is over, because it does not know what the id is for', async () => {
    const minted = mintId({ ...USDC, quoteExpiry: 1_600_000_000 }, TO_MERCHANT);

    await expect(minted).resolves.toMatchObject({ id: expect.stringMatching(/^zkpay1/) as string });
  });

  it('uses the contracts of the snapshot it gets', async () => {
    const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'issuance-closed');

    await expect(mintId(USDC, { ...TO_MERCHANT, snapshot })).rejects.toThrow(
      'Update @zkpay/sdk to the latest version.',
    );
  });

  it.each<[string, MintParams, MintContext]>([
    ['amout', { ...USDC, amout: '1' } as MintParams, TO_MERCHANT],
    ['amount', { ...USDC, amount: undefined } as unknown as MintParams, TO_MERCHANT],
    ['snapshots', USDC, { ...TO_MERCHANT, snapshots: {} } as MintContext],
    ['destination', USDC, { destination: undefined } as unknown as MintContext],
  ])('refuses a wrong option: %s', async (option, params, context) => {
    await expect(mintId(params, context)).rejects.toMatchObject({
      name: 'SdkConfigError',
      message: expect.stringContaining(option) as string,
    });
  });
});
