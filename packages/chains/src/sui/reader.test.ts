import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TESTNET_CHAIN_ID } from '../../test/sui/fake-chain.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { MERCHANT, PACKAGE_ID, REGISTRY_ID, USDC_TYPE } from '../../test/sui/payment.js';
import { CONTRACT, OBJECT_DIGEST } from '../../test/sui/publish.js';
import type { SuiCoinObject, SuiReader } from '../types.js';
import { formatSuiAddress } from './address.js';
import { createSuiGrpcReader } from './grpc.js';
import { createSuiGraphqlReader } from './reader.js';

const NOBODY_ANSWERS = 'http://127.0.0.1:9';

function makeCoins(count: number): readonly SuiCoinObject[] {
  return Array.from({ length: count }, (_, index) => ({
    coinObjectId: formatSuiAddress(
      new Uint8Array(32).fill(0xc0).with(30, index >> 8).with(31, index & 0xff),
    ),
    version: String(index + 1),
    digest: OBJECT_DIGEST,
    balance: 10n ** 18n + BigInt(index),
  }));
}

describe.each([
  {
    transport: 'GraphQL',
    coinMethod: 'graphql',
    createReader: ({ graphqlUrl }: FakeSuiNode, timeoutMs?: number) =>
      createSuiGraphqlReader(graphqlUrl, timeoutMs === undefined ? {} : { timeoutMs }),
    connect: (url: string) => createSuiGraphqlReader(url),
  },
  {
    transport: 'gRPC',
    coinMethod: 'ListOwnedObjects',
    createReader: ({ url }: FakeSuiNode, timeoutMs?: number) =>
      createSuiGrpcReader(url, {
        network: 'testnet',
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
    connect: (url: string) => createSuiGrpcReader(url),
  },
])('a Sui reader over $transport', ({ createReader, connect }) => {
  let node: FakeSuiNode;
  let reader: SuiReader;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    reader = createReader(node);
  });
  afterEach(() => {
    node.close();
  });

  it('names the chain', async () => {
    await expect(reader.chainIdentifier()).resolves.toBe(TESTNET_CHAIN_ID);
  });

  it('reads the type and the owner of an object', async () => {
    await expect(reader.getObject('0x11')).resolves.toMatchObject({
      objectId: `0x${'0'.repeat(62)}11`,
      type: `${PACKAGE_ID}::deposit::Registry`,
      content: { ownerType: 'Shared' },
    });
  });

  it('reads the transaction that published a package', async () => {
    await expect(reader.getPublishTransaction(PACKAGE_ID)).resolves.toEqual(CONTRACT.transaction);
  });

  it('lists every coin of an account with 2,500 of them', async () => {
    node.chain.coins = makeCoins(2_500);
    const coins = await reader.listCoins(MERCHANT, USDC_TYPE);
    const byId = (a: SuiCoinObject, b: SuiCoinObject) => (a.coinObjectId < b.coinObjectId ? -1 : 1);
    expect(coins.toSorted(byId)).toEqual(node.chain.coins);
  });

  it('lists nothing for an empty account', async () => {
    await expect(reader.listCoins(MERCHANT, USDC_TYPE)).resolves.toEqual([]);
  });

  it('leaves out coins owned as party objects across pages', async () => {
    const [normal, party] = makeCoins(2);
    if (normal === undefined || party === undefined) throw new Error('Expected two coins');
    const partyCoins = Array.from({ length: 55 }, (_, index) => ({
      ...party,
      coinObjectId: formatSuiAddress(
        new Uint8Array(32).fill(0xd0).with(30, index >> 8).with(31, index & 0xff),
      ),
      balance: 9_999n,
      owner: 'ConsensusAddressOwner' as const,
    }));
    node.chain.coins = [...partyCoins, normal];
    await expect(reader.listCoins(MERCHANT, USDC_TYPE)).resolves.toEqual([normal]);
  });

  it('reads both parts of a balance', async () => {
    node.chain.coins = makeCoins(2);
    node.chain.addressBalance = 7n;
    await expect(reader.getBalance(MERCHANT, USDC_TYPE)).resolves.toEqual({
      totalBalance: 2n * 10n ** 18n + 8n,
      coinObjectsBalance: 2n * 10n ** 18n + 1n,
      addressBalance: 7n,
    });
  });

  it.each([{ status: 404 }, { status: 503 }, 'connection lost'] as const)(
    'reports %j as no answer, and names only the origin',
    async (reply) => {
      node.intercept = () => reply;
      const error = await reader.getObject(REGISTRY_ID).catch((err: unknown) => err as Error);
      expect(error).toMatchObject({ code: 'TRANSPORT' });
      expect((error as Error).message).toContain(new URL(node.url).origin);
    },
  );

  it('gives up on a node that does not answer in time', async () => {
    node.intercept = () => 'no answer';
    await expect(createReader(node, 50).getBalance(MERCHANT, USDC_TYPE)).rejects.toMatchObject({
      code: 'TRANSPORT',
      message: expect.stringContaining('timeout') as string,
    });
  });

  it('reports a node that nobody runs', async () => {
    await expect(connect(NOBODY_ANSWERS).chainIdentifier()).rejects.toMatchObject({
      code: 'TRANSPORT',
    });
  });

  it('refuses a URL that fetch cannot request, without repeating it', () => {
    expect(() => connect('sui.example.test/api-key')).toThrow(
      new RangeError('RPC URL must be an http:// or https:// URL without a username or password'),
    );
  });
});
