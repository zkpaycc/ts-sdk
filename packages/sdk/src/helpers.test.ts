import { describe, expect, it, vi } from 'vitest';
import { createChainReaders } from './readers.js';
import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import type { AnyFamilyAdapter, ReaderOptions } from '@zkpay/core';
import {
  createZkpay,
  inspectPaymentId,
  isSameAddress,
  normalizeAddress,
} from './index.js';
import { mintId } from './mint.js';
import { WALLETS, withStatus } from '../test/merchant.js';

describe('Phase 3B SDK generic helpers', () => {
  it('inspectPaymentId verifies anchor, derives deposit, and formats asset & checkout URL', async () => {
    const minted = await mintId(
      { network: 'base-sepolia', asset: 'USDC', amount: '25000000' },
      { destination: WALLETS.evm },
    );
    const inspected = await inspectPaymentId(minted.id);
    expect(inspected.id).toBe(minted.id);
    expect(inspected.digest).toBe(minted.digest);
    expect(inspected.ref).toBe(minted.ref);
    expect(inspected.family).toBe('eip155');
    expect(inspected.scheme).toBe('eip155/1');
    expect(inspected.destination).toBe(WALLETS.evm);
    expect(inspected.deposit.address).toBe(minted.deposit.address);
    expect(inspected.asset?.symbol).toBe('USDC');
    expect(inspected.amount).toBe(25_000_000n);
    expect(inspected.checkoutUrl).toBe(minted.checkoutUrl);
  });

  it('normalizeAddress and isSameAddress work by network or family', () => {
    expect(normalizeAddress('base-sepolia', WALLETS.evm.toLowerCase())).toBe(WALLETS.evm);
    expect(normalizeAddress('eip155', WALLETS.evm.toLowerCase())).toBe(WALLETS.evm);
    expect(isSameAddress('base-sepolia', WALLETS.evm, WALLETS.evm.toLowerCase())).toBe(true);
    expect(isSameAddress('sui-testnet', '0x1', `0x${'0'.repeat(63)}1`)).toBe(true);
    expect(isSameAddress('eip155', WALLETS.evm, WALLETS.sui)).toBe(false);
  });

  it('inspectAsset falls back to registry metadata when reader returns null', async () => {
    const zkpay = createZkpay({
      rpcs: { 'base-sepolia': 'https://rpc.example' },
      adapters: [
        {
          family: 'eip155',
          code: 1,
          schemes: [1],
          tokenStandards: { erc20: 'erc20' },
          parseAddress: () => new Uint8Array(20).fill(1),
          formatAddress: () => WALLETS.evm,
          encodeToken: () => new Uint8Array(20).fill(2),
          deploymentConstants: () => ({}),
          checkAnchor: () => Promise.resolve({ status: 'unchecked', reason: 'no-reader' }),
          deriveDeposit: () =>
            Promise.resolve({ family: 'eip155', scheme: 1, address: WALLETS.evm, raw: new Uint8Array(20), extras: {} }),
          paymentRequest: (_id, deposit) => ({ kind: 'address', address: deposit.address }),
          readBalances: () => Promise.resolve([]),
          checkDestination: () => Promise.resolve({ status: 'accepted' }),
          inspectAsset: () => Promise.resolve(null),
          createReader: () => ({}),
        },
      ],
    });
    const metadata = await zkpay.inspectAsset('base-sepolia', 'USDC');
    expect(metadata).toMatchObject({ symbol: 'USDC', decimals: 6, standard: 'erc20' });
  });

  it('forwards timeoutMs and fetch through createChainReaders', () => {
    const registry = createRegistryClient(getSnapshot());
    const customFetch = vi.fn<typeof fetch>();
    let received: ReaderOptions | undefined;
    const adapter: AnyFamilyAdapter = {
      family: 'eip155',
      code: 1,
      schemes: [1],
      tokenStandards: { erc20: 'erc20' },
      parseAddress: () => new Uint8Array(20).fill(1),
      formatAddress: () => WALLETS.evm,
      encodeToken: () => new Uint8Array(20).fill(2),
      deploymentConstants: () => ({}),
      checkAnchor: () => Promise.resolve({ status: 'unchecked', reason: 'no-reader' }),
      deriveDeposit: () =>
        Promise.resolve({ family: 'eip155', scheme: 1, address: WALLETS.evm, raw: new Uint8Array(20), extras: {} }),
      paymentRequest: (_id, deposit) => ({ kind: 'address', address: deposit.address }),
      readBalances: () => Promise.resolve([]),
      checkDestination: () => Promise.resolve({ status: 'accepted' }),
      createReader: (_endpoint, opts) => {
        received = opts;
        return {};
      },
    };
    const readers = createChainReaders({ 'base-sepolia': 'https://rpc.example' }, registry, {
      timeoutMs: 4_321,
      fetch: customFetch,
    });
    const network = registry.getNetworkBySlug('base-sepolia');
    if (network === undefined) throw new Error('missing base-sepolia');
    readers.readerOn(network, adapter);
    expect(received?.timeoutMs).toBe(4_321);
    expect(received?.fetch).toBe(customFetch);
  });

  it('preflights getOrCreateChannel for closed deployments before calling the API', async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const zkpay = createZkpay({
      apiKey: 'zk_test_1',
      snapshot: withStatus('eip155:84532', 'issuance-closed'),
      fetch: fetchSpy,
    });
    await expect(
      zkpay.getOrCreateChannel({ network: 'base-sepolia', asset: 'USDC', referenceId: 'cust-1' }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_ANCHOR', reason: 'not-deployed' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
