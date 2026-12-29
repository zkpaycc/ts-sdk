import path from 'node:path';
import { FAMILY_CODES, createAdapterSet } from '@zkpay/core';
import { encodeMinimalUint } from '@zkpay/core/bytes';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import { makeEvmId, nativeAsset, tokenAsset } from '../../test/evm/payment.js';
import { startJsonRpcServer } from '../../test/json-rpc-server.js';
import { eip155Adapter, schemeConstants } from './index.js';

const CHECKSUMMED = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE = encodeMinimalUint(8453n);

function flipLastBit(bytes: Uint8Array): Uint8Array {
  return bytes.map((byte, index) => (index === bytes.length - 1 ? byte ^ 1 : byte));
}

describe('eip155Adapter', () => {
  const { factory, factoryBytes, treasury } = schemeConstants();
  const anchor = flipLastBit(factoryBytes);

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: eip155Adapter,
      validId: makeEvmId({ chainId: 8453n }),
      otherId: makeEvmId({ chainId: 1n }),
      invalidAnchorId: makeEvmId({ anchor }),
      deployment: { anchor: factory, treasury },
      unknownDeployment: { anchor: CHECKSUMMED, treasury },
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

describe('the @zkpay/sdk/evm entry', () => {
  it('loads no chain library and no contract code', async () => {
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
    expect(loaded.filter((file) => /sweep|initcode|abi/.test(file))).toEqual([]);
  });
});
