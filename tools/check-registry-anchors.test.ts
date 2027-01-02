import { NETWORKS, getSchemeDeployment, getSnapshot, type SchemeDeployment } from '@zkpay/registry';
import { schemeConstants } from '@zkpay/chains/evm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startEvmNode, type FakeEvmNodeOptions } from '../packages/chains/test/evm/fake-node.ts';
import { startJsonRpcServer, type JsonRpcServer } from '../packages/chains/test/json-rpc-server.ts';
import { FakeSuiNode } from '../packages/chains/test/sui/fake-node.ts';
import { PACKAGE_ID, REGISTRY_ID, ROOT_ID } from '../packages/chains/test/sui/payment.ts';
import { checkActiveDeployments } from './check-registry-anchors.ts';

const { factory, implementation } = schemeConstants();
const FACTORY_WITH_ANOTHER_LAST_BYTE = `${factory.slice(0, -2).toLowerCase()}00`;

function listed(caip2: string, scheme: string): SchemeDeployment {
  const deployment = getSchemeDeployment(caip2, scheme);
  if (deployment === undefined) throw new Error(`The registry has no ${scheme} on ${caip2}`);
  return deployment;
}

const onBaseSepolia = listed(NETWORKS.BASE_SEPOLIA, 'eip155/1');

describe('checkActiveDeployments', () => {
  const servers: Pick<JsonRpcServer, 'url' | 'close'>[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });

  const serve = async (server: Promise<JsonRpcServer>) => {
    servers.push(await server);
  };
  const serveBaseSepolia = (options: FakeEvmNodeOptions = {}) =>
    serve(startEvmNode({ contracts: [factory, implementation], ...options }));

  const check = async (deployment: SchemeDeployment) => {
    const snapshot = { ...getSnapshot(), schemeDeployments: [deployment] };
    const checks = await checkActiveDeployments(snapshot, () => servers.map(({ url }) => url));
    return checks.map(({ problem }) => problem);
  };

  it('accepts a contract that is on its chain', async () => {
    await serveBaseSepolia();
    expect(await check(onBaseSepolia)).toEqual([undefined]);
  });

  it('leaves out a deployment that is only planned', async () => {
    expect(await check({ ...onBaseSepolia, status: 'planned' })).toEqual([]);
  });

  it.each([
    ['the factory', [implementation]],
    ['the implementation', [factory]],
  ])('refuses an EVM network without %s', async (_, contracts) => {
    await serveBaseSepolia({ contracts });
    expect(await check(onBaseSepolia)).toEqual(['the contract is not deployed']);
  });

  it('refuses a contract that the adapter does not know', async () => {
    await serveBaseSepolia();
    const problems = await check({ ...onBaseSepolia, anchor: FACTORY_WITH_ANOTHER_LAST_BYTE });
    expect(problems).toEqual([expect.stringContaining('does not know the factory')]);
  });

  it('refuses a scheme that the adapter does not know', async () => {
    await serveBaseSepolia();
    expect(await check({ ...onBaseSepolia, scheme: 'eip155/2' })).toEqual([
      `${onBaseSepolia.anchor}: unsupported: unknown-scheme`,
    ]);
  });

  it('refuses a node that serves another chain', async () => {
    await serveBaseSepolia({ chainId: 1 });
    expect(await check(onBaseSepolia)).toEqual([expect.stringContaining('eip155:1')]);
  });

  describe('on Sui', () => {
    const onSuiTestnet: SchemeDeployment = {
      caip2: NETWORKS.SUI_TESTNET,
      scheme: 'sui/1',
      status: 'active',
      anchor: REGISTRY_ID,
      rootId: ROOT_ID,
      registries: [REGISTRY_ID],
      deployTx: '7BM4nsf59u3xM4q6FbQskDYh5B6qEtqQ4oMfGCyvVTSW',
      deployBlock: 424_634_057,
    };

    beforeEach(async () => {
      const node = await FakeSuiNode.start();
      servers.push({
        url: node.graphqlUrl,
        close() {
          node.close();
        },
      });
    });

    it('accepts the package that the Registry belongs to', async () => {
      expect(await check({ ...onSuiTestnet, packageId: PACKAGE_ID })).toEqual([undefined]);
    });

    it.each([
      ['another package', { packageId: REGISTRY_ID }],
      ['no package', {}],
    ])('refuses a list that names %s', async (_, named) => {
      const problems = await check({ ...onSuiTestnet, ...named });
      expect(problems).toEqual([`${REGISTRY_ID}: the package on the chain is ${PACKAGE_ID}`]);
    });

    it('refuses a list that names another rootId', async () => {
      const problems = await check({
        ...onSuiTestnet,
        packageId: PACKAGE_ID,
        rootId: REGISTRY_ID,
      });
      expect(problems).toEqual([`${REGISTRY_ID}: the root on the chain is ${ROOT_ID}`]);
    });
  });

  it.each([
    [NETWORKS.BASE_SEPOLIA, 'eip155/1'],
    [NETWORKS.SOLANA_DEVNET, 'solana/1'],
    [NETWORKS.SUI_TESTNET, 'sui/1'],
  ])('refuses %s while its node is down', async (caip2, scheme) => {
    await serve(startJsonRpcServer(() => ({ status: 503 })));
    expect(await check(listed(caip2, scheme))).toEqual([expect.any(String)]);
  });

  it('refuses a network without a node', async () => {
    expect(await check(onBaseSepolia)).toEqual(['no RPC is known']);
  });

  it('refuses a network that is not in the snapshot', async () => {
    expect(await check({ ...onBaseSepolia, caip2: 'eip155:5' })).toEqual([
      'the snapshot has no such network',
    ]);
  });

  it('refuses a chain family without an adapter', async () => {
    const ton = { ...onBaseSepolia, caip2: 'tvm:-3', scheme: 'tvm/1' };
    const [example] = getSnapshot().networks;
    if (example === undefined) throw new Error('The registry has no networks');
    const network = { ...example, caip2: ton.caip2, family: 'tvm', networkRef: '0xfffffffd' };
    const snapshot = { ...getSnapshot(), networks: [network], schemeDeployments: [ton] };
    expect(await checkActiveDeployments(snapshot)).toEqual([
      { network: 'tvm:-3', scheme: 'tvm/1', problem: '@zkpay/sdk has no adapter for tvm' },
    ]);
  });
});
