import { eip155Adapter, type Eip155Reader } from '@zkpay/chains/evm';
import type { AnyFamilyAdapter } from '@zkpay/core';
import { createRegistryClient, getSnapshot, type Network } from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startEvmNode, type FakeEvmNodeOptions } from '../../chains/test/evm/fake-node.js';
import type { JsonRpcServer } from '../test/json-rpc-server.js';
import { FOREIGN_WALLET } from '../test/merchant.js';
import type { ByNetwork } from './by-network.js';
import { WrongNetworkError } from './errors.js';
import { resolveNetwork, type NetworkName } from './networks.js';
import { createChainReaders, type RpcSource } from './readers.js';

const registry = createRegistryClient(getSnapshot());
const adapter = eip155Adapter as unknown as AnyFamilyAdapter;

function readerOn(network: NetworkName, rpcs?: ByNetwork<RpcSource>): Eip155Reader {
  const readers = createChainReaders(rpcs, registry);
  return readers.readerOn(resolveNetwork(registry, network), adapter) as Eip155Reader;
}

describe('createChainReaders', () => {
  const nodes: JsonRpcServer[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const node of nodes.splice(0)) node.close();
  });

  async function startNode(options?: FakeEvmNodeOptions): Promise<JsonRpcServer> {
    const node = await startEvmNode(options);
    nodes.push(node);
    return node;
  }

  it.each([
    ['base-sepolia', 84_532, 100],
    ['sepolia', 11_155_111, 6],
  ] as const)('reads %s at confirmation depth %i', async (network, chainId, depth) => {
    const blockNumber = 1_000n;
    const node = await startNode({ chainId, blockNumber, balances: { native: 5n } });
    const expectedTag = `0x${(blockNumber - BigInt(depth)).toString(16)}`;

    await expect(readerOn(network, { [network]: node.url }).getBalance(FOREIGN_WALLET)).resolves.toBe(5n);
    expect(node.calls.at(-1)).toEqual({ method: 'eth_getBalance', params: [FOREIGN_WALLET, expectedTag] });
  });

  it('reads bnb-testnet at finalized tag', async () => {
    const node = await startNode({ chainId: 97, balances: { native: 5n } });

    await expect(
      readerOn('bnb-testnet', { 'bnb-testnet': node.url }).getBalance(FOREIGN_WALLET),
    ).resolves.toBe(5n);
    expect(node.calls.at(-1)).toEqual({
      method: 'eth_getBalance',
      params: [FOREIGN_WALLET, 'finalized'],
    });
  });

  describe('on a network whose rule for a final payment it does not know', () => {
    const base = resolveNetwork(registry, 'base');
    const withRule = (rule: { kind: string; value: string | number | null }): Network => ({
      ...base,
      finality: { ...base.finality, ...rule },
    });

    it.each([
      { kind: 'depth', value: 'TBD-1' },
      { kind: 'depth', value: null },
      { kind: 'tag', value: 'justified' },
      { kind: 'tag', value: null },
      { kind: 'votes', value: 7 },
    ])('refuses to count money with %j', (rule) => {
      const readers = createChainReaders(undefined, registry);

      expect(() => readers.finalReaderOn(withRule(rule), adapter)).toThrow(
        'This version of @zkpay/sdk does not know when a payment on Base counts as confirmed',
      );
      expect(readers.readerOn(withRule(rule), adapter)).toBeDefined();
    });

    it('leaves that to a reader of the merchant', () => {
      const reader = eip155Adapter.createReader('https://rpc.example');
      const readers = createChainReaders({ base: reader }, registry);

      expect(readers.finalReaderOn(withRule({ kind: 'votes', value: 7 }), adapter)).toBe(reader);
    });
  });

  it('counts at once what a checkpoint on Sui has, because it never goes away', () => {
    const readers = createChainReaders(undefined, registry);

    expect(readers.finalReaderOn(resolveNetwork(registry, 'sui-testnet'), adapter)).toBeDefined();
  });

  it('refuses an RPC that serves another network', async () => {
    const node = await startNode({ chainId: 137 });
    const reader = readerOn('base-sepolia', { 'base-sepolia': node.url });

    await expect(reader.getBalance(FOREIGN_WALLET)).rejects.toThrow(
      new WrongNetworkError(node.url, 'eip155:84532', 'eip155:137'),
    );
  });

  it('asks the next URL of a list when one does not answer', async () => {
    const node = await startNode({ balances: { native: 7n } });
    const down = await startNode();
    down.close();
    const reader = readerOn('base-sepolia', { 'base-sepolia': [down.url, node.url] });

    await expect(reader.getBalance(FOREIGN_WALLET)).resolves.toBe(7n);
  });

  it('uses a reader as it is', () => {
    const reader = eip155Adapter.createReader('https://rpc.example');

    expect(readerOn('base', { base: reader })).toBe(reader);
  });

  it('falls back to the public RPCs of the network', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(url);
      return Promise.resolve(Response.json({ jsonrpc: '2.0', id: 1, result: '0x2105' }));
    });

    await readerOn('base').getBalance(FOREIGN_WALLET);

    expect(new Set(urls)).toEqual(new Set([getPublicRpcs('eip155:8453')[0]]));
  });

  it('has no reader where nobody runs a public RPC', () => {
    const base = resolveNetwork(registry, 'base');
    const local = { ...base, caip2: 'eip155:31337', name: 'Anvil' };

    expect(createChainReaders(undefined, registry).readerOn(local, adapter)).toBeUndefined();
  });

  it('knows the networks that the merchant has an RPC for', () => {
    const readers = createChainReaders({ base: 'https://rpc.example' }, registry);

    expect(readers.isConfigured(resolveNetwork(registry, 'base'))).toBe(true);
    expect(readers.isConfigured(resolveNetwork(registry, 'sepolia'))).toBe(false);
  });

  it('checks the network of an RPC once', async () => {
    const node = await startNode();
    const readers = createChainReaders({ 'base-sepolia': node.url }, registry);
    const network = resolveNetwork(registry, 'base-sepolia');

    for (let i = 0; i < 3; i += 1) {
      await (readers.readerOn(network, adapter) as Eip155Reader).getBalance(FOREIGN_WALLET);
    }

    expect(node.calls.filter(({ method }) => method === 'eth_chainId')).toHaveLength(1);
  });

  it.each<[string, unknown]>([
    ['an empty string', ''],
    ['undefined', undefined],
    ['a name', 'base'],
    ['a password in the URL', 'https://user:pass@rpc.example'],
    ['an empty list', []],
    ['a list with a bad URL', ['https://rpc.example', 'rpc.example']],
    ['a number', 8453],
  ])('refuses %s and does not repeat it', (_label, source) => {
    expect(() => createChainReaders({ base: source } as ByNetwork<RpcSource>, registry)).toThrow(
      expect.objectContaining({
        name: 'SdkConfigError',
        message: 'rpcs.base must be an http(s) URL, a list of them, or a reader',
      }) as Error,
    );
  });
});
