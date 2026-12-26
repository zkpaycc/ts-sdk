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

  it("asks the merchant's RPC about the destination of the network", async () => {
    const zkpay = createZkpay({ destinations: WALLETS, rpcs: { 'base-sepolia': node.url } });

    await expect(zkpay.checkDestination('base-sepolia')).resolves.toEqual(refused);
    expect(JSON.stringify(node.calls)).toContain(WALLETS.evm.slice(2).toLowerCase());
  });

  it('can check another address, also on chains without a destination', async () => {
    const rpcs = { 'eip155:84532': node.url } as const;
    const zkpay = createZkpay({ destinations: { solana: WALLETS.solana }, rpcs });

    await expect(zkpay.checkDestination('base-sepolia', FOREIGN_WALLET)).resolves.toEqual(refused);
    expect(JSON.stringify(node.calls)).toContain(FOREIGN_WALLET.slice(2).toLowerCase());
  });

  it('needs a destination or an address', async () => {
    const zkpay = createZkpay({ destinations: { solana: WALLETS.solana } });

    await expect(zkpay.checkDestination('base-sepolia')).rejects.toThrow(
      'No destination for Base Sepolia. Set destinations.evm in createZkpay',
    );
  });

  it('refuses an address of another kind of chain', async () => {
    const zkpay = createZkpay({ destinations: WALLETS, rpcs: { 'base-sepolia': node.url } });

    await expect(zkpay.checkDestination('base-sepolia', WALLETS.sui)).rejects.toMatchObject({
      name: 'AddressError',
    });
  });

  it('does not say accepted when the RPC cannot tell', async () => {
    const zkpay = createZkpay({ destinations: WALLETS, rpcs: { sepolia: node.url } });

    await expect(zkpay.checkDestination('sepolia')).resolves.toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: { name: 'WrongNetworkError' },
    });
  });
});
