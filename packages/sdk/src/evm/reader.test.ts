import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startJsonRpcServer, type JsonRpcServer } from '../../test/json-rpc-server.js';
import { WrongNetworkError } from '../errors.js';
import { createEip155Reader, type Eip155ReaderOptions } from './reader.js';

const ACCOUNT = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

describe('createEip155Reader', () => {
  let server: JsonRpcServer;

  beforeEach(async () => {
    server = await startJsonRpcServer(({ method }) => ({
      result: method === 'eth_chainId' ? '0x89' : '0x2a',
    }));
  });
  afterEach(() => {
    server.close();
  });

  it('reads the newest block unless told otherwise', async () => {
    await expect(createEip155Reader(server.url).getBalance(ACCOUNT)).resolves.toBe(42n);
    expect(server.calls).toEqual([{ method: 'eth_getBalance', params: [ACCOUNT, 'latest'] }]);
  });

  it.each(['confirmed', { depth: 0 }] as const)('counts the newest block at %j', async (finality) => {
    await createEip155Reader(server.url, { finality }).getBalance(ACCOUNT);

    expect(server.calls).toEqual([{ method: 'eth_getBalance', params: [ACCOUNT, 'latest'] }]);
  });

  it('reads all state at the block tag it is told', async () => {
    const reader = createEip155Reader(server.url, { finality: 'safe' });
    await reader.getBalance(ACCOUNT);
    await reader.getCode(ACCOUNT);
    await reader.call({ to: ACCOUNT, data: new Uint8Array() });
    expect(server.calls.map(({ params }) => params[1])).toEqual(['safe', 'safe', 'safe']);
  });

  it('coalesces concurrent eth_blockNumber calls at a depth', async () => {
    const depthServer = await startJsonRpcServer(({ method }) => ({
      result: method === 'eth_blockNumber' ? '0xc8' : '0x2a',
    }));
    try {
      const reader = createEip155Reader(depthServer.url, { finality: { depth: 100 } });
      await Promise.all([
        reader.getBalance(ACCOUNT),
        reader.getCode(ACCOUNT),
        reader.call({ to: ACCOUNT, data: new Uint8Array() }),
      ]);
      const blockNumberCalls = depthServer.calls.filter(({ method }) => method === 'eth_blockNumber');
      expect(blockNumberCalls).toHaveLength(1);
      expect(
        depthServer.calls
          .filter(({ method }) => method !== 'eth_blockNumber')
          .map(({ params }) => params[1]),
      ).toEqual(['0x64', '0x64', '0x64']);
    } finally {
      depthServer.close();
    }
  });

  it('reads the first block while the chain is shorter than the depth', async () => {
    const lowServer = await startJsonRpcServer(({ method }) => ({
      result: method === 'eth_blockNumber' ? '0x05' : '0x2a',
    }));
    try {
      const reader = createEip155Reader(lowServer.url, { finality: { depth: 100 } });
      await reader.getBalance(ACCOUNT);
      expect(lowServer.calls).toEqual([
        { method: 'eth_blockNumber', params: [] },
        { method: 'eth_getBalance', params: [ACCOUNT, '0x0'] },
      ]);
    } finally {
      lowServer.close();
    }
  });

  it.each<unknown>([{ depth: -1 }, { depth: 1.5 }, { depth: Number.NaN }, {}, 'Finalized', 'latest'])(
    'refuses the finality %j',
    (finality) => {
      expect(() => createEip155Reader(server.url, { finality } as Eip155ReaderOptions)).toThrow(
        "finality must be 'confirmed', 'safe', 'finalized' or { depth } with a whole number",
      );
    },
  );

  it.each([{ blockTag: 'finalized' }, { blockDepth: 100 }])(
    'refuses the option of an earlier version: %j',
    (options) => {
      expect(() => createEip155Reader(server.url, options as Eip155ReaderOptions)).toThrow(
        'createEip155Reader has no option',
      );
    },
  );

  it('refuses an RPC of another chain', async () => {
    const reader = createEip155Reader(server.url, { chainId: 1n });
    await expect(reader.getBalance(ACCOUNT)).rejects.toThrow(
      new WrongNetworkError(server.url, 'eip155:1', 'eip155:137'),
    );
  });

  it('sends the gas and the state override of a call', async () => {
    await createEip155Reader(server.url).call({
      to: ACCOUNT,
      data: Uint8Array.of(1),
      gas: 256n,
      stateOverride: { [ACCOUNT]: { balance: 16n, code: Uint8Array.of(0xfe) } },
    });
    expect(server.calls[0]?.params).toEqual([
      { to: ACCOUNT, data: '0x01', gas: '0x100' },
      'latest',
      { [ACCOUNT]: { balance: '0x10', code: '0xfe' } },
    ]);
  });
});
