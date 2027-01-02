import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startEvmNode } from '../../chains/test/evm/fake-node.js';
import type { JsonRpcServer } from '../test/json-rpc-server.js';
import { FOREIGN_WALLET, WALLETS } from '../test/merchant.js';
import { createZkpay, validateDestination } from './index.js';

describe('validateDestination', () => {
  let node: JsonRpcServer;

  beforeEach(async () => {
    node = await startEvmNode({ takesNative: false });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    node.close();
  });

  const refused = {
    status: 'refused',
    code: 'destination_rejects_native',
    accountKind: 'delegated',
  };

  it("asks the merchant's RPC about the given destination address", async () => {
    const zkpay = createZkpay({ rpcs: { 'base-sepolia': node.url } });

    const res = await zkpay.validateDestination('base-sepolia', WALLETS.evm);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('refused');
    expect(res.results).toEqual([
      { network: 'eip155:84532', slug: 'base-sepolia', check: refused },
    ]);
    expect(JSON.stringify(node.calls)).toContain(WALLETS.evm.slice(2).toLowerCase());
  });

  it('checks any valid address standalone with a CAIP-2 RPC', async () => {
    const res = await validateDestination(['base-sepolia'], FOREIGN_WALLET, {
      rpcs: { 'eip155:84532': node.url },
    });
    expect(res.ok).toBe(false);
    expect(res.results[0]?.check).toEqual(refused);
    expect(JSON.stringify(node.calls)).toContain(FOREIGN_WALLET.slice(2).toLowerCase());
  });

  it('emits smart_contract_network_mismatch and unfunded_destination warnings across networks', async () => {
    const res = await validateDestination(['sepolia', 'base-sepolia'], WALLETS.evm, {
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
          checkDestination: (_dest, network) =>
            Promise.resolve(
              network[0] === 0xaa
                ? { status: 'accepted', accountKind: 'contract', funded: true }
                : { status: 'accepted', accountKind: 'eoa', funded: false },
            ),
          createReader: () => ({}),
        },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.status).toBe('accepted');
    expect(res.warnings).toEqual([
      {
        code: 'smart_contract_network_mismatch',
        message:
          'Destination is a smart contract on eip155:11155111 but not on eip155:84532. Make sure you control it on every selected network.',
        networks: ['eip155:11155111', 'eip155:84532'],
        contractNetworks: ['eip155:11155111'],
        nonContractNetworks: ['eip155:84532'],
      },
      {
        code: 'unfunded_destination',
        message:
          'Destination has no balance yet on eip155:84532. Small first payments may be deferred until it meets account minimums.',
        networks: ['eip155:84532'],
      },
    ]);
  });

  it('requires a non-empty address and non-empty single-family networks', async () => {
    const zkpay = createZkpay();
    await expect(zkpay.validateDestination('base-sepolia', '   ')).rejects.toThrow(
      'validateDestination requires a non-empty address',
    );
    await expect(zkpay.validateDestination([], WALLETS.evm)).rejects.toThrow(
      'validateDestination requires at least one network',
    );
    await expect(zkpay.validateDestination(['base-sepolia', 'sui-testnet'], WALLETS.evm)).rejects.toThrow(
      'validateDestination requires all networks to belong to the same family',
    );
  });

  it('refuses an address of another kind of chain', async () => {
    const zkpay = createZkpay({ rpcs: { 'base-sepolia': node.url } });
    await expect(zkpay.validateDestination('base-sepolia', WALLETS.sui)).rejects.toMatchObject({
      name: 'AddressError',
    });
  });

  it('does not say accepted when the RPC cannot tell', async () => {
    const zkpay = createZkpay({ rpcs: { sepolia: node.url } });
    const res = await zkpay.validateDestination('sepolia', WALLETS.evm);
    expect(res.status).toBe('unchecked');
    expect(res.results[0]?.check).toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: { name: 'WrongNetworkError' },
    });
  });
});
