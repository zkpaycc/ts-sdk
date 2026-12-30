import path from 'node:path';
import { createAdapterSet } from '@zkpay/core';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import { GENESIS_HASH, PROGRAM_ELF, PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import {
  MERCHANT,
  PYUSD_MINT,
  SOL,
  USDC_MINT,
  makeSolanaId,
  tokenAsset,
} from '../../test/solana/payment.js';
import {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  SYSTEM_PROGRAM_ID,
  computeFreshDestinationMinimum,
  computeSolanaProgramHash,
  createSolanaRpcReader,
  decodeSolanaPubkeyRaw,
  schemeConstants,
  solanaAdapter,
} from './index.js';

const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

const cluster = await SolanaCluster.start();
afterAll(() => {
  cluster.close();
});

describe('the Solana adapter', () => {
  const network = decodeSolanaPubkeyRaw(GENESIS_HASH);
  const reader = createSolanaRpcReader(cluster.url);

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: solanaAdapter,
      validId: makeSolanaId(),
      otherId: makeSolanaId({ genesisHash: MAINNET }),
      invalidAnchorId: makeSolanaId({ program: MERCHANT }),
      deployment: { anchor: PROGRAM_ID, treasury: schemeConstants().treasury },
      unknownDeployment: { anchor: PROGRAM_ID, treasury: MERCHANT },
      reader,
      validAddresses: [MERCHANT, USDC_MINT, PYUSD_MINT].map((text) => ({
        text,
        network,
        canonicalText: text,
      })),
      invalidAddresses: [
        { text: '', expectedCode: 'ADDRESS_SHAPE' },
        { text: 'not-valid-base58-0OIl', expectedCode: 'ADDRESS_SHAPE' },
        { text: '1'.repeat(31), expectedCode: 'ADDRESS_SHAPE' },
        { text: SYSTEM_PROGRAM_ID, expectedCode: 'ADDRESS_ZERO' },
      ],
      tokens: [
        { reference: USDC_MINT, standard: 'spl' },
        { reference: PYUSD_MINT, standard: 'token-2022' },
      ],
      assets: [SOL, tokenAsset(USDC_MINT), tokenAsset(PYUSD_MINT, 'token-2022')],
    },
  );

  it('handles the ids of its family', () => {
    expect(createAdapterSet([solanaAdapter]).forId(makeSolanaId())).toBe(solanaAdapter);
  });

  it('leaves Kit and the sweep builder out of the light entry', async () => {
    expect(SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION).toBe(1);
    const { metafile } = await esbuild.build({
      entryPoints: [path.join(import.meta.dirname, 'index.ts')],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      metafile: true,
      write: false,
      external: ['@zkpay/core', '@zkpay/core/*'],
    });
    const heavy = Object.keys(metafile.inputs).filter((file) =>
      /@solana|\/sweep|\/generated\//.test(file),
    );
    expect(heavy).toEqual([]);
  });
});

describe('the constants of the scheme', () => {
  it('describe the program that the tests run', () => {
    expect(schemeConstants()).toMatchObject({
      scheme: 1,
      sbpfVersion: 'v3',
      elfLength: PROGRAM_ELF.length,
      programHash: computeSolanaProgramHash(PROGRAM_ELF).programHash,
    });
  });
});

describe('computeFreshDestinationMinimum', () => {
  it('is what leaves the merchant with the rent after the fee', () => {
    expect(computeFreshDestinationMinimum(329_600n)).toBe(331_257n);
  });

  it('is zero on a cluster without rent', () => {
    expect(computeFreshDestinationMinimum(0n)).toBe(0n);
  });
});
