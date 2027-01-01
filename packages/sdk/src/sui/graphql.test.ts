import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TESTNET_CHAIN_ID } from '../../test/sui/fake-chain.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { MERCHANT, PACKAGE_ID, REGISTRY_ID, USDC_TYPE } from '../../test/sui/payment.js';
import { WrongNetworkError } from '../errors.js';
import { createSuiGraphqlReader } from './reader.js';

const coin = {
  address: REGISTRY_ID,
  version: 1,
  digest: 'x',
  owner: { __typename: 'AddressOwner' },
  contents: { bcs: 'AAAA' },
};
const lastPage = { hasNextPage: false, endCursor: null };

describe('a Sui GraphQL endpoint', () => {
  let node: FakeSuiNode;
  let spare: FakeSuiNode;

  beforeEach(async () => {
    [node, spare] = await Promise.all([FakeSuiNode.start(), FakeSuiNode.start()]);
  });
  afterEach(() => {
    node.close();
    spare.close();
  });

  const answerWith = (data: unknown) => {
    node.intercept = () => ({ body: JSON.stringify({ data }) });
  };

  it.each([
    ['nothing', null],
    ['no address', { address: null }],
    ['no balance', { address: { balance: null } }],
    [
      'a balance without a part',
      { address: { balance: { totalBalance: '5', coinBalance: '5', addressBalance: null } } },
    ],
  ])('that answers with %s has not said that a balance is zero', async (_case, data) => {
    answerWith(data);
    await expect(
      createSuiGraphqlReader(node.graphqlUrl).getBalance(MERCHANT, USDC_TYPE),
    ).rejects.toThrow(`Incomplete GraphQL answer from ${node.url}`);
  });

  it.each([
    ['nothing', null],
    ['no objects', { address: { objects: null } }],
    [
      'a coin without its version',
      { address: { objects: { pageInfo: lastPage, nodes: [{ ...coin, version: null }] } } },
    ],
    [
      'a coin without its owner',
      { address: { objects: { pageInfo: lastPage, nodes: [{ ...coin, owner: null }] } } },
    ],
    [
      'a coin without its owner kind',
      { address: { objects: { pageInfo: lastPage, nodes: [{ ...coin, owner: {} }] } } },
    ],
    [
      'more pages but no cursor',
      { address: { objects: { pageInfo: { hasNextPage: true }, nodes: [] } } },
    ],
  ])('that answers with %s has not listed the coins', async (_case, data) => {
    answerWith(data);
    await expect(
      createSuiGraphqlReader(node.graphqlUrl).listCoins(MERCHANT, USDC_TYPE),
    ).rejects.toThrow('Incomplete GraphQL answer');
  });

  it.each([
    ['an answer without the field', {}],
    ['an object without an owner', { object: { address: REGISTRY_ID, owner: null } }],
  ])('has not said that an object is missing with %s', async (_case, data) => {
    answerWith(data);
    await expect(
      createSuiGraphqlReader(node.graphqlUrl).getObject(REGISTRY_ID),
    ).rejects.toThrow('Incomplete GraphQL answer');
  });

  it('has not said that a package is missing without the field', async () => {
    answerWith({});
    await expect(
      createSuiGraphqlReader(node.graphqlUrl).getPublishTransaction(PACKAGE_ID),
    ).rejects.toThrow('Incomplete GraphQL answer');
  });

  it('that refuses the query is quoted, also when it sends a part of the data', async () => {
    const errors = [{ message: 'too many nodes' }, { message: 'try less' }];
    node.intercept = () => ({ body: JSON.stringify({ data: { object: null }, errors }) });
    await expect(
      createSuiGraphqlReader(node.graphqlUrl).getObject(REGISTRY_ID),
    ).rejects.toMatchObject({
      code: 'RPC',
      message: `${node.url} answered: too many nodes; try less`,
    });
  });

  it('is replaced by the next one while it cannot answer', async () => {
    answerWith({ address: null });
    spare.chain.addressBalance = 5n;
    const reader = createSuiGraphqlReader([node.graphqlUrl, spare.graphqlUrl]);
    await expect(reader.getBalance(MERCHANT, USDC_TYPE)).resolves.toMatchObject({
      addressBalance: 5n,
    });
  });

  it.each([TESTNET_CHAIN_ID, '4c78adac'])(
    'is asked for its chain only once when the reader is made for %s',
    async (chainIdentifier) => {
      const reader = createSuiGraphqlReader(node.graphqlUrl, { chainIdentifier });
      await reader.getBalance(MERCHANT, USDC_TYPE);
      await reader.getBalance(MERCHANT, USDC_TYPE);
      expect(node.requests).toHaveLength(3);
    },
  );

  it('is refused when it serves another chain', async () => {
    const reader = createSuiGraphqlReader(node.graphqlUrl, { chainIdentifier: '35834a8a' });
    await expect(reader.getBalance(MERCHANT, USDC_TYPE)).rejects.toThrow(
      new WrongNetworkError(node.url, 'sui:35834a8a', 'sui:4c78adac'),
    );
  });

  it('may have a URL that is relative to the page', async () => {
    vi.stubGlobal('location', { href: `${node.url}/checkout` });
    const send = vi.fn((url: string | URL | Request) => {
      expect(url).toBe('/graphql');
      return Promise.resolve(Response.json({ data: { chainIdentifier: TESTNET_CHAIN_ID } }));
    });
    try {
      const reader = createSuiGraphqlReader('/graphql', { fetch: send });
      await expect(reader.chainIdentifier()).resolves.toBe(TESTNET_CHAIN_ID);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
