import type { Deposit } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { OBJECT_DIGEST } from '../../test/sui/fake-chain.js';
import { MERCHANT, SUI, USDC_TYPE, coinAsset, makeSuiPayment } from '../../test/sui/payment.js';
import { readBalances } from './balances.js';
import { createSuiGrpcReader } from './grpc.js';
import { createSuiGraphqlReader } from './reader.js';

const USDC = coinAsset(USDC_TYPE);

describe.each([
  ['GraphQL', 'graphql', ({ graphqlUrl }: FakeSuiNode) => createSuiGraphqlReader(graphqlUrl)],
  ['gRPC', 'GetBalance', ({ url }: FakeSuiNode) => createSuiGrpcReader(url)],
])('balances on Sui over %s', (_transport, method, createReader) => {
  let node: FakeSuiNode;
  let deposit: Deposit;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    ({ deposit } = await makeSuiPayment(createReader(node)));
    node.chain.coins = [
      { coinObjectId: MERCHANT, version: '7', digest: OBJECT_DIGEST, balance: 10_000n },
    ];
    node.chain.addressBalance = 20_000n;
  });
  afterEach(() => {
    node.close();
  });

  const read = () => readBalances(deposit, [SUI, USDC], createReader(node));

  it('have a row for the coin objects and one for the address balance', async () => {
    await expect(read()).resolves.toEqual([
      { asset: SUI, amount: 10_000n, form: 'coin-objects' },
      { asset: SUI, amount: 20_000n, form: 'address-balance' },
      { asset: USDC, amount: 10_000n, form: 'coin-objects' },
      { asset: USDC, amount: 20_000n, form: 'address-balance' },
    ]);
  });

  it('are zero for an empty deposit without listing coins', async () => {
    node.chain.coins = [];
    node.chain.addressBalance = 0n;
    const before = node.requests.length;
    expect((await read()).map(({ amount }) => amount)).toEqual([0n, 0n, 0n, 0n]);
    expect(node.requests.length - before).toBe(2);
  });

  it('leaves party-object coins out of coin-objects while keeping address-balance', async () => {
    node.chain.coins = [
      { coinObjectId: MERCHANT, version: '7', digest: OBJECT_DIGEST, balance: 10_000n },
      {
        coinObjectId: `0x${'ab'.repeat(32)}`,
        version: '8',
        digest: OBJECT_DIGEST,
        balance: 50_000n,
        owner: 'ConsensusAddressOwner',
      },
    ];
    node.chain.addressBalance = 20_000n;
    await expect(read()).resolves.toEqual([
      { asset: SUI, amount: 10_000n, form: 'coin-objects' },
      { asset: SUI, amount: 20_000n, form: 'address-balance' },
      { asset: USDC, amount: 10_000n, form: 'coin-objects' },
      { asset: USDC, amount: 20_000n, form: 'address-balance' },
    ]);
  });

  it('are not known when one read fails', async () => {
    node.intercept = (request) =>
      request.method === method && request.body.includes('usdc') ? { status: 503 } : undefined;
    await expect(read()).rejects.toMatchObject({ code: 'TRANSPORT' });
  });
});
