import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startEvmNode } from '../test/evm/fake-node.js';
import type { JsonRpcServer } from '../test/json-rpc-server.js';
import { FOREIGN_WALLET, WALLETS } from '../test/merchant.js';
import { createZkpay } from './index.js';

describe('checkDestination', () => {
  let node: JsonRpcServer;

  beforeEach(async () => {
    node = await startEvmNode({ takesNative: false });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    node.close();
  });

  const refused = { status: 'refused', code: 'destination_rejects_native' };

  it("asks the merchant's RPC about the given destination address", async () => {
    const zkpay = createZkpay({ rpcs: { 'base-sepolia': node.url } });

    await expect(zkpay.checkDestination('base-sepolia', WALLETS.evm)).resolves.toEqual(refused);
    expect(JSON.stringify(node.calls)).toContain(WALLETS.evm.slice(2).toLowerCase());
  });

  it('checks any valid address on a network configured with a CAIP-2 RPC', async () => {
    const rpcs = { 'eip155:84532': node.url } as const;
    const zkpay = createZkpay({ rpcs });

    await expect(zkpay.checkDestination('base-sepolia', FOREIGN_WALLET)).resolves.toEqual(refused);
    expect(JSON.stringify(node.calls)).toContain(FOREIGN_WALLET.slice(2).toLowerCase());
  });

  it('requires a non-empty address', async () => {
    const zkpay = createZkpay();

    await expect(zkpay.checkDestination('base-sepolia', '   ')).rejects.toThrow(
      'checkDestination requires a non-empty address',
    );
  });

  it('refuses an address of another kind of chain', async () => {
    const zkpay = createZkpay({ rpcs: { 'base-sepolia': node.url } });

    await expect(zkpay.checkDestination('base-sepolia', WALLETS.sui)).rejects.toMatchObject({
      name: 'AddressError',
    });
  });

  it('does not say accepted when the RPC cannot tell', async () => {
    const zkpay = createZkpay({ rpcs: { sepolia: node.url } });

    await expect(zkpay.checkDestination('sepolia', WALLETS.evm)).resolves.toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: { name: 'WrongNetworkError' },
    });
  });
});
