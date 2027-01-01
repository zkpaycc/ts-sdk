import { Transaction } from '@mysten/sui/transactions';
import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeGrpcAnswer, encodeGrpcError } from '../../test/sui/fake-grpc.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import {
  MERCHANT,
  PACKAGE_ID,
  REGISTRY_ID,
  USDC_TYPE,
  makeSuiId,
} from '../../test/sui/payment.js';
import { CONTRACT, publishContract } from '../../test/sui/publish.js';
import { checkAnchor } from './anchor.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';

const { INVALID_ARGUMENT, NOT_FOUND, RESOURCE_EXHAUSTED, UNAVAILABLE } = GrpcStatusCode;

describe('a Sui gRPC node', () => {
  let node: FakeSuiNode;
  let reader: SuiGrpcReader;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    reader = createSuiGrpcReader(node.url, { network: 'testnet' });
  });
  afterEach(() => {
    node.close();
  });

  it.each([
    ['no balance', {}],
    ['a balance without its total', { balance: { coinBalance: 5n } }],
    ['parts that do not add up', { balance: { balance: 9n, coinBalance: 5n } }],
  ])('that answers with %s has not said that a balance is zero', async (_case, answer) => {
    const body = GrpcTypes.GetBalanceResponse.toBinary(GrpcTypes.GetBalanceResponse.create(answer));
    node.intercept = () => ({ body: encodeGrpcAnswer(body) });
    await expect(reader.getBalance(MERCHANT, USDC_TYPE)).rejects.toMatchObject({
      code: 'BALANCE_UNREADABLE',
    });
  });

  it.each([
    ['getObject', () => reader.getObject(REGISTRY_ID)],
    ['getPublishTransaction', () => reader.getPublishTransaction(PACKAGE_ID)],
  ])('that answers %s with an empty batch has not said that it is missing', async (_name, read) => {
    const body = GrpcTypes.BatchGetObjectsResponse.toBinary({ objects: [] });
    node.intercept = () => ({ body: encodeGrpcAnswer(body) });
    await expect(read()).rejects.toThrow(`Incomplete answer from ${node.url}: no object`);
  });

  it('that leaves out the owner has not described the object', async () => {
    const object = GrpcTypes.Object.create({ objectId: REGISTRY_ID, objectType: '0x2::a::B' });
    const body = GrpcTypes.BatchGetObjectsResponse.toBinary({
      objects: [{ result: { oneofKind: 'object', object } }],
    });
    node.intercept = () => ({ body: encodeGrpcAnswer(body) });
    await expect(reader.getObject(REGISTRY_ID)).rejects.toThrow('no owner or no type');
  });

  it.each([INVALID_ARGUMENT, NOT_FOUND])(
    'refuses a request with status %i',
    async (status) => {
      node.intercept = () => ({ body: encodeGrpcError(status, 'bad coin type') });
      await expect(reader.getBalance(MERCHANT, USDC_TYPE)).rejects.toMatchObject({
        code: 'RPC',
        rpcCode: status,
        message: `${node.url} answered: bad coin type`,
      });
    },
  );

  it.each([UNAVAILABLE, RESOURCE_EXHAUSTED])(
    'does not answer when it ends the call with status %i',
    async (status) => {
      node.intercept = () => ({ body: encodeGrpcError(status, 'try later') });
      await expect(reader.getBalance(MERCHANT, USDC_TYPE)).rejects.toMatchObject({
        code: 'TRANSPORT',
        message: `No answer from ${node.url}: try later`,
      });
    },
  );

  it('ends every call of its client in time, also the ones that build a transaction', async () => {
    node.intercept = () => 'no answer';
    const transaction = new Transaction();
    transaction.setSender(MERCHANT);
    const { call } = createSuiGrpcReader(node.url, { timeoutMs: 50 });
    await expect(call((client) => transaction.build({ client }))).rejects.toMatchObject({
      code: 'TRANSPORT',
    });
  });

  it('does not hide an error that is not about the node', async () => {
    const mistake = new TypeError('mistake');
    await expect(reader.call(() => Promise.reject(mistake))).rejects.toBe(mistake);
  });
});

describe('a Sui gRPC node that pruned the transaction which published the package', () => {
  const { digest, transaction: publish } = CONTRACT;
  let node: FakeSuiNode;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    node.chain.publish = 'pruned';
  });
  afterEach(() => {
    node.close();
  });

  const check = (
    options: { readonly historyUrl?: string } = { historyUrl: node.historyUrl },
    id = makeSuiId(),
  ) => checkAnchor(id, createSuiGrpcReader(node.url, { network: 'testnet', ...options }));

  it('can still prove the package with the transaction of the history endpoint', async () => {
    node.history.set(digest, publish);
    await expect(check()).resolves.toMatchObject({ status: 'verified' });
  });

  it('can do the same after an answer without the bytes of the transaction', async () => {
    const transaction = GrpcTypes.ExecutedTransaction.create();
    const body = GrpcTypes.BatchGetTransactionsResponse.toBinary({
      transactions: [{ result: { oneofKind: 'transaction', transaction } }],
    });
    node.intercept = ({ method }) =>
      method === 'BatchGetTransactions' ? { body: encodeGrpcAnswer(body) } : undefined;
    node.history.set(digest, publish);
    await expect(check()).resolves.toMatchObject({ status: 'verified' });
  });

  it('still refuses a package whose transaction keeps the UpgradeCap', async () => {
    const transaction = new Transaction();
    const cap = transaction.publish({ modules: [], dependencies: [] });
    transaction.transferObjects([cap], MERCHANT);
    const other = await publishContract(transaction);
    node.chain.showContract(other);
    node.chain.publish = 'pruned';
    node.history.set(other.digest, other.transaction);
    await expect(
      check({ historyUrl: node.historyUrl }, makeSuiId({ registry: other.registryId })),
    ).resolves.toEqual({ status: 'unsupported', reason: 'code-mismatch' });
  });

  it('says why nobody could be asked for the transaction', async () => {
    await expect(check({})).resolves.toMatchObject({
      status: 'unchecked',
      cause: { message: expect.stringMatching(`${digest}.*not found`) as string },
    });
  });

  it('says what both endpoints answered', async () => {
    await expect(check()).resolves.toMatchObject({
      status: 'unchecked',
      cause: {
        message: expect.stringMatching(`${digest}.*not found; Incomplete GraphQL answer`) as string,
      },
    });
  });

  it('does not trust the history endpoint', async () => {
    node.history.set(digest, (await publishContract(new Transaction())).transaction);
    await expect(check()).resolves.toMatchObject({
      status: 'unchecked',
      cause: { message: expect.stringContaining('another transaction') as string },
    });
  });

  it('does not ask the history endpoint while the node has the transaction', async () => {
    node.chain.publish = publish;
    await expect(check()).resolves.toMatchObject({ status: 'verified' });
    expect(node.countRequests('history')).toBe(0);
  });
});
