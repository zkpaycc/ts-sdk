import {
  FAMILY_CODES,
  UnsupportedSchemeError,
  decodeId,
  encodeId,
  type DecodedId,
} from '@zkpay/core';
import { hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { NETWORKS } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET, WALLETS, withStatus } from '../test/merchant.js';
import { DestinationMismatchError, SdkConfigError, createZkpay, type ZkpayConfig } from './index.js';
import { anchorFromRegistry, mintId } from './mint.js';
import { deriveSuiRegistryId } from '@zkpay/chains/sui';

type Fields = DecodedId['fields'];

async function mintOwn(): Promise<string> {
  const { id } = await mintId(
    { network: 'base-sepolia', asset: 'USDC', amount: '25000000' },
    { destination: WALLETS.evm },
  );
  return id;
}

async function changeOwn(change: Partial<Fields>): Promise<string> {
  return encodeId({ ...decodeId(await mintOwn()).fields, ...change });
}

function assertOwnId(
  id: string,
  expectedDestination: string = WALLETS.evm,
  config: ZkpayConfig = {},
): DecodedId {
  return createZkpay(config).assertOwnId(id, expectedDestination);
}

describe('assertOwnId', () => {
  it('returns the terms of a payment to the expected destination', async () => {
    expect(assertOwnId(await mintOwn()).terms.amount).toBe(25_000_000n);
  });

  it.each<[string, Partial<Fields>]>([
    ['destination', { destination: hexToBytes(FOREIGN_WALLET) }],
    ['anchor', { anchor: hexToBytes(FOREIGN_WALLET) }],
    ['network', { networkRef: Uint8Array.of(0x7a, 0x69) }],
  ])('refuses a payment with another %s', async (field, change) => {
    const id = await changeOwn(change);

    expect(() => assertOwnId(id)).toThrow(
      expect.objectContaining({ name: 'DestinationMismatchError', field }) as Error,
    );
  });

  it('refuses a payment on chains that this version has no adapter for', async () => {
    const id = await changeOwn({
      family: FAMILY_CODES.near,
      networkRef: utf8ToBytes('testnet'),
      anchor: new Uint8Array(32).fill(1),
      destination: utf8ToBytes('merchant.testnet'),
      terms: [],
    });

    expect(() => assertOwnId(id)).toThrow(
      new DestinationMismatchError('family', 'This version of @zkpay/sdk does not support near'),
    );
  });

  it('names a family that nobody registered', async () => {
    const id = await changeOwn({ family: 200 });

    expect(() => assertOwnId(id)).toThrow('This version of @zkpay/sdk does not support the unknown family 200');
  });

  it('refuses an empty expectedDestination', async () => {
    const id = await mintOwn();

    expect(() => assertOwnId(id, '   ')).toThrow(SdkConfigError);
  });

  it.each(['nonsense', '', 'zkpay1qqqq'])('refuses "%s", which is no payment id', (id) => {
    expect(() => assertOwnId(id)).toThrow(
      expect.objectContaining({ name: 'DestinationMismatchError', field: 'id' }) as Error,
    );
  });

  it('refuses a scheme that this version does not know', async () => {
    const id = await changeOwn({ scheme: 2 });

    expect(() => assertOwnId(id)).toThrow(UnsupportedSchemeError);
  });

  it.each(['issuance-closed', 'recovery-only', 'a-later-status'])(
    'still knows a payment through a contract that is %s',
    async (status) => {
      const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, status);
      const id = await mintOwn();

      expect(assertOwnId(id, WALLETS.evm, { snapshot }).fields.scheme).toBe(1);
    },
  );

  it('refuses a payment through a contract that is not deployed', async () => {
    const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'planned');
    const id = await mintOwn();

    expect(() => assertOwnId(id, WALLETS.evm, { snapshot })).toThrow(
      'The payment does not go through the zkpay contract on Base Sepolia',
    );
  });

  describe('with an anchor override', () => {
    const anchor = anchorFromRegistry(
      withStatus(NETWORKS.BASE_SEPOLIA, 'active'),
      'eip155',
      1,
      NETWORKS.BASE_SEPOLIA,
    );
    const snapshot = withStatus(NETWORKS.BASE_SEPOLIA, 'planned');
    const config = { snapshot, anchorOverrides: { 'base-sepolia': anchor } };

    it('goes by the override and not by the registry', async () => {
      expect(assertOwnId(await mintOwn(), WALLETS.evm, config).fields.anchor).toEqual(anchor.anchor);
    });

    it('refuses a payment that names another scheme at the same contract', async () => {
      const id = await changeOwn({ scheme: 2 });

      expect(() => assertOwnId(id, WALLETS.evm, config)).toThrow(
        'The payment does not go through the zkpay contract on Base Sepolia',
      );
    });
  });

  it('accepts Sui payment IDs on Registry #0, #1, and unlisted #2 under the same Root', async () => {
    const dest = `0x${'5e'.repeat(32)}`;
    const rootId = '0x368129d792a527d36f5169eaed36fca6fa682cb619324773212635a7474001e4';
    const { id } = await mintId({ network: 'sui-testnet', asset: 'SUI' }, { destination: dest });
    const decoded = decodeId(id);
    for (const index of [0, 1, 2]) {
      const reg = deriveSuiRegistryId(rootId, index);
      const shardId = encodeId({
        ...decoded.fields,
        anchor: hexToBytes(reg.slice(2)),
      });
      expect(assertOwnId(shardId, dest).fields.scheme).toBe(1);
    }
    const bogusId = encodeId({
      ...decoded.fields,
      anchor: new Uint8Array(32).fill(0x99),
    });
    expect(() => assertOwnId(bogusId, dest)).toThrow(DestinationMismatchError);
  });
});
