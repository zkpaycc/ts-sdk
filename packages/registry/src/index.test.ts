import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fromCaip2, toCaip19, toCaip2 } from '@zkpay/core';
import { hexToBytes, toPrefixedHex, utf8ToBytes } from '@zkpay/core/bytes';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  DEFAULT_ENDPOINTS,
  NETWORKS,
  NETWORK_REF_MAP,
  SNAPSHOT_SHA256,
  SPEC_REF,
  getExplorerAddressUrl,
  getExplorerTxUrl,
  getNativeAsset,
  getNetwork,
  getNetworkBySlug,
  getSnapshot,
  listAssets,
  listNetworks,
  listWebhookSigners,
  type Network,
  type SchemeDeployment,
} from './index.js';

const snapshotFile = readFileSync(new URL('../snapshot.json', import.meta.url), 'utf8');
const { networks, assets, schemeDeployments } = getSnapshot();

describe('the bundled snapshot', () => {
  it('is snapshot.json, byte for byte', () => {
    expect(JSON.stringify(getSnapshot())).toBe(snapshotFile);
  });

  it('has the hash that the package names', () => {
    expect(hash('sha256', snapshotFile)).toBe(SNAPSHOT_SHA256);
  });

  it('names the spec release it comes from', () => {
    expect(SPEC_REF).toEqual({
      tag: expect.stringMatching(/^registry-v\d+\.\d+\.\d+/) as string,
      commit: expect.stringMatching(/^[0-9a-f]{40}$/) as string,
    });
  });

  it('cannot be changed by one caller for all others', () => {
    const [deployment] = schemeDeployments;
    expect(() => Object.assign(deployment ?? {}, { anchor: '0x0' })).toThrow(TypeError);
  });

  it('has a network behind every constant of NETWORKS', () => {
    expect(Object.values(NETWORKS).filter((caip2) => getNetwork(caip2) === undefined)).toEqual([]);
  });

  it('names one active webhook signer', () => {
    expect(listWebhookSigners({ environment: 'production', status: 'active' })).toHaveLength(1);
  });

  it('has a contract on the five testnets', () => {
    expect(listNetworks({ status: 'active' }).every(({ testnet }) => testnet)).toBe(true);
    expect(listNetworks({ status: 'active' })).toHaveLength(5);
  });

  it('exports default service endpoints', () => {
    expect(DEFAULT_ENDPOINTS).toEqual({
      api: 'https://api.zkpay.cc',
      pay: 'https://pay.zkpay.cc',
      realtime: 'wss://rt.zkpay.cc',
      dashboard: 'https://app.zkpay.cc',
      docs: 'https://docs.zkpay.cc',
    });
    expect(Object.isFrozen(DEFAULT_ENDPOINTS)).toBe(true);
  });

  it('indexes bundled networks by slug, native asset, assets list, and explorers', () => {
    expect(getNetworkBySlug('base')?.caip2).toBe(NETWORKS.BASE);
    expect(getNativeAsset(NETWORKS.BASE)?.symbol).toBe('ETH');
    expect(listAssets(NETWORKS.BASE).some(({ symbol }) => symbol === 'USDC')).toBe(true);
    expect(getExplorerTxUrl(NETWORKS.BASE, '0xabc')).toBe('https://basescan.org/tx/0xabc');
    expect(getExplorerAddressUrl(NETWORKS.BASE, '0x123')).toBe('https://basescan.org/address/0x123');
  });

  it('says in its types that a value can still be a placeholder', () => {
    type Placeholder = `TBD-${string}`;
    expectTypeOf<SchemeDeployment['deployBlock']>().toEqualTypeOf<number | Placeholder>();
    expectTypeOf<Network['finality']['reorgWindow']>().toEqualTypeOf<number | Placeholder>();
  });
});

describe('the CAIP ids of @zkpay/core', () => {
  it.each(networks.map(({ caip2, family, networkRef }) => [caip2, family, networkRef] as const))(
    'writes %s from the bytes in a payment id',
    (caip2, family, networkRef) => {
      expect(toCaip2(family, hexToBytes(networkRef), NETWORK_REF_MAP)).toBe(caip2);
    },
  );

  const readable = networks.filter(({ family }) => family !== 'solana');
  it.each(readable.map(({ caip2, networkRef }) => [caip2, networkRef] as const))(
    'reads the bytes of %s back',
    (caip2, networkRef) => {
      const { networkRef: bytes } = fromCaip2(caip2, NETWORK_REF_MAP) ?? {};
      expect(bytes && toPrefixedHex(bytes)).toBe(networkRef);
    },
  );

  const encodeContract: Readonly<Record<string, (contract: string) => Uint8Array>> = {
    eip155: hexToBytes,
    sui: utf8ToBytes,
  };
  const encodable = assets.flatMap(({ id, network, contract }) => {
    const { family = '', networkRef = '' } = getNetwork(network) ?? {};
    const encode = encodeContract[family];
    if (contract !== null && encode === undefined) return [];
    return [{ id, family, networkRef, term: contract === null ? undefined : encode?.(contract) }];
  });
  it.each(encodable)('writes $id', ({ id, family, networkRef, term }) => {
    expect(toCaip19(family, hexToBytes(networkRef), term, NETWORK_REF_MAP)).toBe(id);
  });
});
