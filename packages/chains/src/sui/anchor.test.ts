import { Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import type { SuiReader } from '../types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FakeRegistry, ReadFailure, ShownContract } from '../../test/sui/fake-chain.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { MAINNET_REF, PACKAGE_ID, REGISTRY_ID, ROOT_ID, makeSuiId } from '../../test/sui/payment.js';
import {
  COMPILED,
  CONTRACT,
  OBJECT_DIGEST,
  createdId,
  encodeRegistryBcs,
  publishContract,
  publishedBy,
} from '../../test/sui/publish.js';
import { deriveSuiRegistryId } from './deposit.js';
import { checkAnchor } from './anchor.js';
import { buildImmutablePublishTx } from './deploy.js';
import { createSuiGrpcReader } from './grpc.js';
import { createSuiGraphqlReader } from './reader.js';

const OTHER_ID = `0x${'33'.repeat(32)}`;
const [CODE = ''] = COMPILED.modules;
const COPY = await publishContract(buildImmutablePublishTx(OTHER_ID));

function changeOneByte(code: string): string {
  const bytes = fromBase64(code);
  return toBase64(bytes.with(-10, (bytes.at(-10) ?? 0) ^ 1));
}

function publishOnly(change: Partial<typeof COMPILED> = {}): {
  readonly tx: Transaction;
  readonly cap: TransactionObjectArgument;
} {
  const tx = new Transaction();
  return { tx, cap: tx.publish({ ...COMPILED, ...change }) };
}

function makeImmutable(tx: Transaction, cap: TransactionObjectArgument): Transaction {
  tx.moveCall({ target: '0x2::package::make_immutable', arguments: [cap] });
  return tx;
}

function publishImmutable(change: Partial<typeof COMPILED>): Transaction {
  const { tx, cap } = publishOnly(change);
  return makeImmutable(tx, cap);
}

describe.each([
  ['GraphQL', ({ graphqlUrl }: FakeSuiNode) => createSuiGraphqlReader(graphqlUrl)],
  ['gRPC', ({ url }: FakeSuiNode) => createSuiGrpcReader(url, { network: 'testnet' })],
])('a Sui anchor over %s', (_transport, createReader) => {
  let node: FakeSuiNode;
  let reader: SuiReader;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    reader = createReader(node);
  });
  afterEach(() => {
    node.close();
  });

  const check = (id = makeSuiId()) => checkAnchor(id, reader);

  it('is verified when the Registry belongs to the published package', async () => {
    await expect(check()).resolves.toMatchObject({
      status: 'verified',
      anchor: {
        family: 'sui',
        source: 'chain',
        constants: { packageId: PACKAGE_ID, rootId: ROOT_ID, registryId: REGISTRY_ID, registryIndex: 0 },
      },
    });
  });

  it('is verified for Registry #1 derived from the same Root', async () => {
    const registry1 = deriveSuiRegistryId(ROOT_ID, 1);
    node.chain.registry = {
      type: `${PACKAGE_ID}::deposit::Registry`,
      owner: 'Shared',
      bcs: encodeRegistryBcs(registry1, ROOT_ID, 1),
    };
    await expect(check(makeSuiId({ registry: registry1 }))).resolves.toMatchObject({
      status: 'verified',
      anchor: {
        family: 'sui',
        source: 'chain',
        constants: { packageId: PACKAGE_ID, rootId: ROOT_ID, registryId: registry1, registryIndex: 1 },
      },
    });
  });

  it('is refused when Registry BCS has a forged root or index', async () => {
    const forged = encodeRegistryBcs(REGISTRY_ID, ROOT_ID, 1);
    node.chain.registry = {
      type: `${PACKAGE_ID}::deposit::Registry`,
      owner: 'Shared',
      bcs: forged,
    };
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });
  });

  it('is verified when an address balance paid for the publish', async () => {
    const contract = await publishContract(undefined, 'an address balance');
    node.chain.showContract(contract);
    const { packageId, rootId, registryId } = contract;
    await expect(check(makeSuiId({ registry: registryId }))).resolves.toMatchObject({
      status: 'verified',
      anchor: { constants: { packageId, rootId, registryId, registryIndex: 0 } },
    });
  });

  it.each<[string, ShownContract]>([
    ["somebody else's copy of the contract", COPY],
    ['another package', { ...CONTRACT, packageId: OTHER_ID }],
    ['another publish transaction', { ...COPY, packageId: PACKAGE_ID }],
  ])('is refused when the node names %s', async (_case, lie) => {
    node.chain.showContract(lie);
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });
  });

  it('is refused when the node shows our code for the Registry of another contract', async () => {
    const other = await publishContract(publishOnly().tx);
    node.chain.showContract({ ...CONTRACT, packageId: other.packageId });
    await expect(check(makeSuiId({ registry: other.registryId }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'anchor-mismatch',
    });
  });

  it.each([
    ['FeeCollectorCap', 'Root', 'a coin', 2],
    ['package', 'gas coin', 'an address balance', 1],
  ] as const)(
    'is refused when the id names the %s and the node calls the %s a package',
    async (_named, _shown, gasFrom, index) => {
      const contract = await publishContract(undefined, gasFrom);
      const rootId = createdId(contract.digest, index);
      const registryId = deriveSuiRegistryId(rootId, 0);
      node.chain.showContract({ ...contract, packageId: createdId(contract.digest, index - 1), rootId });
      const id = makeSuiId({ registry: registryId });
      await expect(check(id)).resolves.toEqual({
        status: 'unsupported',
        reason: 'anchor-mismatch',
      });
    },
  );

  it('is of another network when the node serves one', async () => {
    await expect(check(makeSuiId({ networkRef: MAINNET_REF }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'network-mismatch',
    });
  });

  it.each<[string, Partial<FakeRegistry>]>([
    ['is an object of another type', { type: `${PACKAGE_ID}::deposit::Other` }],
    ['is of a type inside another type', { type: `0x2::coin::Coin<${PACKAGE_ID}::deposit::Registry>` }],
    ['belongs to one account', { owner: 'AddressOwner' }],
  ])('is refused when the Registry %s', async (_case, change) => {
    node.chain.registry = { ...(node.chain.registry as FakeRegistry), ...change };
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });
  });

  it('is not deployed without its Registry', async () => {
    node.chain.registry = null;
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'not-deployed' });
  });

  it('is not deployed without its package', async () => {
    node.chain.packageRead = null;
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'not-deployed' });
  });

  it.each<ReadFailure>(['unavailable', 'HTTP 404'])(
    'stays unchecked when a read ends with "%s"',
    async (failure) => {
      const { registry } = node.chain;
      node.chain.registry = failure;
      await expect(check()).resolves.toMatchObject({ status: 'unchecked', reason: 'reader-failed' });

      node.chain.registry = registry;
      node.chain.packageRead = failure;
      await expect(check()).resolves.toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
    },
  );

  it.each<[string, () => Transaction]>([
    ['has other code', () => publishImmutable({ modules: [changeOneByte(CODE)] })],
    ['has another module', () => publishImmutable({ modules: [CODE, CODE] })],
    [
      'links to another package',
      () => publishImmutable({ dependencies: [...COMPILED.dependencies, OTHER_ID] }),
    ],
    ['only publishes', () => publishOnly().tx],
    [
      'transfers the UpgradeCap',
      () => {
        const { tx, cap } = publishOnly();
        tx.transferObjects([cap], OTHER_ID);
        return tx;
      },
    ],
    [
      'passes another UpgradeCap to make_immutable',
      () => {
        const { tx } = publishOnly();
        const otherCap = { objectId: OTHER_ID, version: '1', digest: OBJECT_DIGEST };
        return makeImmutable(tx, tx.objectRef(otherCap));
      },
    ],
    [
      'names the UpgradeCap by its place in the result',
      () => makeImmutable(publishOnly().tx, { $kind: 'NestedResult', NestedResult: [0, 0] }),
    ],
    [
      'calls make_immutable of another package',
      () => {
        const { tx, cap } = publishOnly();
        tx.moveCall({ target: `${OTHER_ID}::package::make_immutable`, arguments: [cap] });
        return tx;
      },
    ],
    [
      'calls another function of the package module',
      () => {
        const { tx, cap } = publishOnly();
        tx.moveCall({ target: '0x2::package::only_dep_upgrades', arguments: [cap] });
        return tx;
      },
    ],
    [
      'has a command after make_immutable',
      () => {
        const { tx, cap } = publishOnly();
        makeImmutable(tx, cap).publish({ modules: [], dependencies: [] });
        return tx;
      },
    ],
    [
      'does not start with the publish',
      () => {
        const tx = new Transaction();
        return makeImmutable(tx, tx.moveCall({ target: `${OTHER_ID}::deposit::cap` }));
      },
    ],
  ])('is refused when the publish transaction %s', async (_case, build) => {
    const contract = await publishContract(build());
    node.chain.showContract(contract);
    await expect(check(makeSuiId({ registry: contract.registryId }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'code-mismatch',
    });
  });

  it('is refused when the publish is a transaction of another version', async () => {
    const contract = publishedBy(CONTRACT.transaction.with(0, 1));
    node.chain.showContract(contract);
    await expect(check(makeSuiId({ registry: contract.registryId }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'code-mismatch',
    });
  });

  it('stays unchecked when the package does not name its publish transaction', async () => {
    node.chain.publishDigest = undefined;
    await expect(check()).resolves.toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
  });

  it('stays unchecked when the node pruned the publish transaction', async () => {
    node.chain.publish = 'pruned';
    await expect(check()).resolves.toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: { message: expect.stringMatching(/published the package,? could not be read/) as string },
    });
  });
});

describe('a Sui anchor', () => {
  it('stays unchecked without a reader', async () => {
    await expect(checkAnchor(makeSuiId())).resolves.toEqual({
      status: 'unchecked',
      reason: 'no-reader',
    });
  });

  it('is unknown in another scheme', async () => {
    await expect(checkAnchor(makeSuiId({ scheme: 2 }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'unknown-scheme',
    });
  });
});
