import { hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import fixture from '../test/fixture-snapshot.json' with { type: 'json' };
import { createRegistryClient, type NetworkFilter } from './client.js';
import { isOpen } from './deployments.js';
import type { Snapshot } from './types.gen.js';

const BASE = 'eip155:8453';
const SUI_USDC = '0xabc::usdc::USDC';
const SUI_PAIR = '0xabc::pool::LP<0x2::sui::SUI, 0xabc::usdc::USDC>';

const suiAsset = (contract: string, id: string) => ({
  id,
  network: 'sui:mainnet',
  standard: 'sui-coin',
  contract,
  decimals: 6,
  symbol: 'TEST',
  name: 'Test',
  sweepThreshold: '1',
});
const baseSnapshot = structuredClone(fixture) as unknown as Snapshot;
const snapshot: Snapshot = {
  ...baseSnapshot,
  assets: [
    ...baseSnapshot.assets,
    suiAsset(SUI_USDC, 'sui:mainnet/coin:0xabc%3A%3Ausdc%3A%3AUSDC'),
    suiAsset(SUI_PAIR, `sui:mainnet/coin:${encodeURIComponent(SUI_PAIR)}`),
  ],
};
const registry = createRegistryClient(snapshot);

describe('getNetwork', () => {
  it('finds a network by its CAIP-2 id', () => {
    expect(registry.getNetwork('tron:728126428')?.name).toBe('TRON Mainnet');
  });

  it.each(['', 'not-a-caip2', 'eip155:999999999', 'constructor'])('gives undefined for "%s"', (id) => {
    expect(registry.getNetwork(id)).toBeUndefined();
  });
});

describe('getNetworkBySlug', () => {
  const withSlugs = createRegistryClient({
    ...snapshot,
    networks: snapshot.networks.map((network) =>
      network.caip2 === BASE ? { ...network, slug: 'base' } : network,
    ),
  });

  it('finds a network by its slug', () => {
    expect(withSlugs.getNetworkBySlug('base')?.caip2).toBe(BASE);
  });

  it.each(['', 'unknown', 'constructor'])('gives undefined for "%s"', (slug) => {
    expect(withSlugs.getNetworkBySlug(slug)).toBeUndefined();
  });
});

describe('getNativeAsset', () => {
  it('finds the native asset for a network', () => {
    expect(registry.getNativeAsset(BASE)?.id).toBe(`${BASE}/slip44:60`);
  });

  it('gives undefined for a network without a native asset', () => {
    expect(registry.getNativeAsset('eip155:999999999')).toBeUndefined();
  });
});

describe('getNetworkByRef', () => {
  it.each([
    ['eip155', hexToBytes('2105'), BASE],
    ['tron', hexToBytes('2b6653dc'), 'tron:728126428'],
    ['tvm', hexToBytes('ffffff11'), 'tvm:-239'],
    ['sui', hexToBytes('35834a8a'), 'sui:mainnet'],
    ['near', utf8ToBytes('mainnet'), 'near:mainnet'],
  ])('finds a network of %s by the bytes in a payment id', (family, ref, caip2) => {
    expect(registry.getNetworkByRef(family, ref)?.caip2).toBe(caip2);
  });

  it.each([
    ['an unknown family', 'dogecoin', hexToBytes('2105')],
    ['the ref of another family', 'tron', hexToBytes('2105')],
    ['no bytes', 'eip155', new Uint8Array()],
  ])('gives undefined for %s', (_, family, ref) => {
    expect(registry.getNetworkByRef(family, ref)).toBeUndefined();
  });
});

describe('getAsset', () => {
  it('finds a native coin', () => {
    expect(registry.getAsset(`${BASE}/slip44:60`)?.symbol).toBe('ETH');
  });

  it.each([
    ['with its checksum', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'],
    ['in lowercase', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
    ['in capitals', '0x833589FCD6EDB6E08F4C7C32D4F71B54BDA02913'],
  ])('finds an ERC-20 token by its address %s', (_, address) => {
    expect(registry.getAsset(`${BASE}/erc20:${address}`)?.symbol).toBe('USDC');
  });

  it.each([
    ['plain', SUI_USDC, SUI_USDC],
    ['encoded', encodeURIComponent(SUI_USDC), SUI_USDC],
    ['encoded in small letters', '0xabc%3a%3ausdc%3a%3aUSDC', SUI_USDC],
    ['plain with type arguments', SUI_PAIR, SUI_PAIR],
    ['encoded with type arguments', encodeURIComponent(SUI_PAIR), SUI_PAIR],
  ])('finds a Sui coin by its type, %s', (_, written, contract) => {
    expect(registry.getAsset(`sui:mainnet/coin:${written}`)?.contract).toBe(contract);
  });

  it.each([
    ['nothing', ''],
    ['no CAIP-19 id', 'USDC'],
    ['a token that is not listed', `${BASE}/erc20:0x0000000000000000000000000000000000000000`],
    ['a Solana mint in another case', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:epjfwdd5aufqssqem2qn1xzybapc8g4weggkzwytdt1v'],
    ['a broken encoding', 'sui:mainnet/coin:0xabc%3'],
  ])('gives undefined for %s', (_, id) => {
    expect(registry.getAsset(id)).toBeUndefined();
  });
});

describe('getSchemeDeployment', () => {
  it('finds the contract of a scheme on a network', () => {
    expect(registry.getSchemeDeployment(BASE, 'eip155/1')?.status).toBe('active');
  });

  it.each([
    ['another version', BASE, 'eip155/99'],
    ['a network without one', 'near:mainnet', 'near/1'],
  ])('gives undefined for %s', (_, network, scheme) => {
    expect(registry.getSchemeDeployment(network, scheme)).toBeUndefined();
  });
});

describe('listNetworks', () => {
  const list = (filter?: NetworkFilter): string[] =>
    registry.listNetworks(filter).map(({ caip2 }) => caip2);

  it('lists every network without a filter', () => {
    expect(list()).toHaveLength(7);
  });

  it('filters by family', () => {
    expect(list({ family: 'eip155' })).toEqual(['eip155:11155111', BASE]);
  });

  it('filters by the status of a deployment', () => {
    expect(list({ status: 'active' })).toEqual([BASE]);
  });

  it('filters by what the status of a deployment means', () => {
    expect(list({ deployment: isOpen })).toEqual([BASE]);
    expect(list({ deployment: (deployment) => !isOpen(deployment) })).toEqual(['eip155:11155111']);
  });

  describe('with a second contract that no longer takes payments', () => {
    const second = createRegistryClient({
      ...snapshot,
      schemeDeployments: snapshot.schemeDeployments.flatMap((deployment) => [
        deployment,
        { ...deployment, scheme: 'eip155/2', status: 'recovery-only' },
      ]),
    });

    it.each<[string, NetworkFilter]>([
      ['status', { scheme: 'eip155/2', status: 'active' }],
      ['meaning', { scheme: 'eip155/2', deployment: isOpen }],
    ])('needs one deployment that has both the scheme and the %s', (_, filter) => {
      expect(second.listNetworks(filter)).toEqual([]);
    });
  });

  it('gives a new list, so that a caller may sort it', () => {
    registry.listNetworks().reverse();
    expect(list()[0]).toBe('eip155:11155111');
  });
});

describe('listWebhookSigners', () => {
  it.each([
    [{}, 1],
    [{ environment: 'production', status: 'active' }, 1],
    [{ environment: 'staging' }, 0],
    [{ status: 'retired' }, 0],
  ])('filters by %o', (filter, count) => {
    expect(registry.listWebhookSigners(filter)).toHaveLength(count);
  });
});

describe('listAssets', () => {
  it('lists all assets or only those on a given network', () => {
    expect(registry.listAssets().length).toBe(snapshot.assets.length);
    const baseAssets = registry.listAssets(BASE);
    expect(baseAssets.length).toBeGreaterThan(0);
    expect(baseAssets.every((asset) => asset.network === BASE)).toBe(true);
    expect(registry.listAssets('unknown:1')).toEqual([]);
  });
});

describe('getExplorerTxUrl and getExplorerAddressUrl', () => {
  it('formats explorer links from a network id or object', () => {
    const base = registry.getNetwork(BASE);
    if (base === undefined) throw new Error('expected base network');
    expect(registry.getExplorerTxUrl(BASE, '0xabc')).toBe(
      `${base.explorers[0].base.replace(/\/+$/, '')}${base.explorers[0].tx.replace('{hash}', '0xabc')}`,
    );
    expect(registry.getExplorerAddressUrl(base, '0x123')).toBe(
      `${base.explorers[0].base.replace(/\/+$/, '')}${base.explorers[0].address.replace('{address}', '0x123')}`,
    );
    expect(registry.getExplorerTxUrl('unknown:1', '0xabc')).toBeUndefined();
    expect(registry.getExplorerAddressUrl('unknown:1', '0x123')).toBeUndefined();
  });
});

describe('getNetworkRefMap', () => {
  it('names the networks of lookup-mapped families only', () => {
    expect(registry.getNetworkRefMap()).toEqual({ '35834a8a': 'sui:mainnet' });
  });
});
