import { Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import type { SuiReader } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OBJECT_DIGEST,
  encodeRegistry,
  type FakeRegistry,
  type ReadFailure,
} from '../../test/sui/fake-chain.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { MAINNET_REF, PACKAGE_ID, REGISTRY_ID, makeSuiId } from '../../test/sui/payment.js';
import { checkAnchor } from './anchor.js';
import { createSuiGrpcReader } from './grpc.js';
import { createSuiGraphqlReader } from './reader.js';
import { schemeConstants } from './scheme.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const OTHER_ID = `0x${'22'.repeat(32)}`;

function publishOnly(): { readonly tx: Transaction; readonly cap: TransactionObjectArgument } {
  const tx = new Transaction();
  const cap = tx.publish({
    modules: [...SUI_1_SCHEME.modulesBase64],
    dependencies: [...SUI_1_SCHEME.dependencies],
  });
  return { tx, cap };
}

function makeImmutable(tx: Transaction, cap: TransactionObjectArgument): Transaction {
  tx.moveCall({ target: '0x2::package::make_immutable', arguments: [cap] });
  return tx;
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
        constants: { packageId: PACKAGE_ID, registryId: REGISTRY_ID },
      },
    });
  });

  it('is verified when make_immutable takes the only result by its index', async () => {
    const { tx, cap } = publishOnly();
    const [first] = cap as unknown as readonly TransactionObjectArgument[];
    await node.chain.publishWith(makeImmutable(tx, first ?? cap));
    await expect(check()).resolves.toMatchObject({ status: 'verified' });
  });

  it('is of another network when the node serves one', async () => {
    await expect(check(makeSuiId({ networkRef: MAINNET_REF }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'network-mismatch',
    });
  });

  it.each<[string, Partial<FakeRegistry>]>([
    ['pays its fees to somebody else', { contents: encodeRegistry(REGISTRY_ID, OTHER_ID) }],
    ['is an object of another type', { type: `${PACKAGE_ID}::deposit::Other` }],
    ['is of a type inside another type', { type: `0x2::coin::Coin<${PACKAGE_ID}::deposit::Registry>` }],
    ['belongs to one account', { owner: 'AddressOwner' }],
  ])('is refused when the Registry %s', async (_case, change) => {
    node.chain.registry = { ...(node.chain.registry as FakeRegistry), ...change };
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });
  });

  it.each<[string, Uint8Array | null]>([
    ['missing', null],
    ['empty', new Uint8Array()],
    ['only the id', encodeRegistry().slice(0, 32)],
    ['one byte short', encodeRegistry().slice(0, 63)],
    ['one byte long', new Uint8Array([...encodeRegistry(), 0])],
    ['those of another object', encodeRegistry(OTHER_ID)],
  ])('stays unchecked when the contents of the Registry are %s', async (_case, contents) => {
    node.chain.registry = { ...(node.chain.registry as FakeRegistry), contents };
    await expect(check()).resolves.toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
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

  it('is refused when one byte of the code differs', async () => {
    const { deposit = new Uint8Array() } = node.chain.modules;
    const index = deposit.length - 10;
    node.chain.modules = { deposit: deposit.with(index, (deposit[index] ?? 0) ^ 1) };
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'code-mismatch' });
  });

  it('is refused when the package has another module', async () => {
    const { deposit = new Uint8Array() } = node.chain.modules;
    node.chain.modules = { deposit, other: deposit };
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'code-mismatch' });
  });

  it('is refused when the module does not have the address of its package', async () => {
    node.chain.modules = { deposit: fromBase64(SUI_1_SCHEME.modulesBase64[0] ?? '') };
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'code-mismatch' });
  });

  it('rejects a package that links to a dependency other than 0x1 or 0x2', async () => {
    node.chain.linkage = ['0x1', '0x2', OTHER_ID];
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'code-mismatch' });
  });

  it.each<[string, () => Transaction]>([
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
    await node.chain.publishWith(build());
    await expect(check()).resolves.toEqual({ status: 'unsupported', reason: 'not-immutable' });
  });

  it('stays unchecked when the package does not name its publish transaction', async () => {
    node.chain.publishDigest = undefined;
    await expect(check()).resolves.toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
  });

  it.each(['pruned', 'genesis'] as const)(
    'stays unchecked when the publish transaction is %s',
    async (publish) => {
      node.chain.publish = publish;
      await expect(check()).resolves.toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
    },
  );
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

  it('pays its fees to the treasury of the scheme', () => {
    expect(schemeConstants().treasury).toBe(SUI_1_SCHEME.treasury);
  });
});
