import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startJsonRpcServer, type JsonRpcServer } from '../../test/json-rpc-server.js';
import { WrongNetworkError } from '../errors.js';
import { createEip155Reader } from './reader.js';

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

  it('reads all state at the block tag it is told', async () => {
    const reader = createEip155Reader(server.url, { blockTag: 'safe' });
    await reader.getBalance(ACCOUNT);
    await reader.getCode(ACCOUNT);
    await reader.call({ to: ACCOUNT, data: new Uint8Array() });
    expect(server.calls.map(({ params }) => params[1])).toEqual(['safe', 'safe', 'safe']);
  });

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
