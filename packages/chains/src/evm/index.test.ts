import path from 'node:path';
import { FAMILY_CODES, createAdapterSet } from '@zkpay/core';
import { encodeMinimalUint } from '@zkpay/core/bytes';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import { toEventSelector } from 'viem';
import { makeEvmId, nativeAsset, tokenAsset } from '../../test/evm/payment.js';
import { startJsonRpcServer } from '../../test/json-rpc-server.js';
import {
  EVM_EVENT_TOPICS,
  ZKPAY_DEPOSIT_FACTORY_ABI,
  eip155Adapter,
  isEip7702Delegation,
  isSmartContractCode,
  readSweptTotal,
  schemeConstants,
} from './index.js';

const CHECKSUMMED = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE = encodeMinimalUint(8453n);

function flipLastBit(bytes: Uint8Array): Uint8Array {
  return bytes.map((byte, index) => (index === bytes.length - 1 ? byte ^ 1 : byte));
}

describe('eip155Adapter', () => {
  const { factory, factoryBytes } = schemeConstants();
  const anchor = flipLastBit(factoryBytes);

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: eip155Adapter,
      validId: makeEvmId({ chainId: 8453n }),
      otherId: makeEvmId({ chainId: 1n }),
      invalidAnchorId: makeEvmId({ anchor }),
      deployment: { anchor: factory },
      unknownDeployment: { anchor: CHECKSUMMED },
      validAddresses: [
        { text: CHECKSUMMED, network: BASE, canonicalText: CHECKSUMMED },
        { text: CHECKSUMMED.toLowerCase(), network: BASE, canonicalText: CHECKSUMMED },
      ],
      invalidAddresses: [
        { text: 'not-an-address', expectedCode: 'ADDRESS_SHAPE' },
        { text: CHECKSUMMED.replace('C51', 'c51'), expectedCode: 'ADDRESS_CHECKSUM' },
        { text: `0x${'0'.repeat(40)}`, expectedCode: 'ADDRESS_ZERO' },
      ],
      tokens: [{ reference: USDC, standard: 'erc20' }],
      assets: [nativeAsset(8453n), tokenAsset(USDC, 8453n)],
    },
  );

  it('is found by the family of an id', () => {
    const id = makeEvmId();
    expect(id.fields.family).toBe(FAMILY_CODES.eip155);
    expect(createAdapterSet([eip155Adapter]).forId(id)).toBe(eip155Adapter);
  });

  it('does not know another scheme', async () => {
    await expect(eip155Adapter.checkAnchor(makeEvmId({ scheme: 2 }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'unknown-scheme',
    });
  });

  it('does not know another factory', async () => {
    await expect(eip155Adapter.checkAnchor(makeEvmId({ anchor }))).resolves.toEqual({
      status: 'unsupported',
      reason: 'anchor-mismatch',
    });
  });

  it('creates a reader for one network and finality', async () => {
    const server = await startJsonRpcServer(({ method }) => ({
      result: method === 'eth_chainId' ? '0x2105' : '0x1',
    }));
    try {
      const reader = eip155Adapter.createReader(server.url, { network: BASE, finality: 'safe' });
      await reader.getBalance(CHECKSUMMED);
      expect(server.calls).toEqual([
        { method: 'eth_chainId', params: [] },
        { method: 'eth_getBalance', params: [CHECKSUMMED, 'safe'] },
      ]);
    } finally {
      server.close();
    }
  });

  it.each([6, 100])('creates a reader for confirmation depth %i', async (depth) => {
    const head = 500n;
    const expectedBlock = `0x${(head - BigInt(depth)).toString(16)}`;
    const server = await startJsonRpcServer(({ method }) => ({
      result:
        method === 'eth_chainId'
          ? '0x2105'
          : method === 'eth_blockNumber'
            ? `0x${head.toString(16)}`
            : '0x1',
    }));
    try {
      const reader = eip155Adapter.createReader(server.url, {
        network: BASE,
        finality: { depth },
      });
      await reader.getBalance(CHECKSUMMED);
      expect(server.calls).toEqual([
        { method: 'eth_chainId', params: [] },
        { method: 'eth_blockNumber', params: [] },
        { method: 'eth_getBalance', params: [CHECKSUMMED, expectedBlock] },
      ]);
    } finally {
      server.close();
    }
  });
});

describe('the @zkpay/chains/evm entry', () => {
  it('loads no chain library and no sweep/initcode code', async () => {
    const { metafile } = await esbuild.build({
      entryPoints: [path.join(import.meta.dirname, 'index.ts')],
      bundle: true,
      metafile: true,
      write: false,
      format: 'esm',
      packages: 'external',
    });
    const loaded = Object.values(metafile.inputs).flatMap(({ imports }) =>
      imports.map((entry) => entry.path),
    );
    expect(loaded).not.toContain('viem');
    expect(loaded.filter((file) => /sweep|initcode/.test(file))).toEqual([]);
  });

  it('matches viem event topic selectors and classifies EIP-7702 delegation code', () => {
    const event = (name: string) => {
      const found = ZKPAY_DEPOSIT_FACTORY_ABI.find(
        (
          entry,
        ): entry is Extract<(typeof ZKPAY_DEPOSIT_FACTORY_ABI)[number], { readonly type: 'event' }> =>
          entry.type === 'event' && entry.name === name,
      );
      if (found === undefined) throw new Error(`Missing event ${name} in ABI`);
      return found;
    };
    expect(EVM_EVENT_TOPICS.received).toBe(toEventSelector(event('Received')).toLowerCase());
    expect(EVM_EVENT_TOPICS.swept).toBe(toEventSelector(event('Swept')).toLowerCase());
    expect(EVM_EVENT_TOPICS.payoutDeferred).toBe(toEventSelector(event('PayoutDeferred')).toLowerCase());
    expect(EVM_EVENT_TOPICS.depositDeployed).toBe(toEventSelector(event('DepositDeployed')).toLowerCase());
    expect(EVM_EVENT_TOPICS.sweepFailed).toBe(toEventSelector(event('SweepFailed')).toLowerCase());

    const delegation = Uint8Array.of(0xef, 0x01, 0x00, ...new Uint8Array(20).fill(0x11));
    expect(isEip7702Delegation(delegation)).toBe(true);
    expect(isSmartContractCode(delegation)).toBe(false);
    expect(isSmartContractCode(new Uint8Array())).toBe(false);
    expect(isSmartContractCode(Uint8Array.of(0x60, 0x00))).toBe(true);
    expect(isSmartContractCode(delegation.subarray(0, 22))).toBe(true);
    expect(readSweptTotal([], { factory: CHECKSUMMED, deposit: CHECKSUMMED, asset: null })).toBe(0n);
  });
});
