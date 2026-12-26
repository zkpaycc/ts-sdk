import path from 'node:path';
import { createAdapterSet } from '@zkpay/core';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import { afterAll, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import {
  MAINNET_REF,
  MERCHANT,
  PACKAGE_ID,
  REGISTRY_ID,
  SUI,
  TESTNET_REF,
  USDC_TYPE,
  coinAsset,
  makeSuiId,
} from '../../test/sui/payment.js';
import { WrongNetworkError } from '../errors.js';
import {
  createSuiGraphqlReader,
  normalizeSuiAddress,
  schemeConstants,
  suiAdapter,
} from './index.js';

const node = await FakeSuiNode.start();
afterAll(() => {
  node.close();
});

describe('the Sui adapter', () => {
  const reader = createSuiGraphqlReader(node.graphqlUrl);
  const deployment = {
    anchor: REGISTRY_ID,
    treasury: schemeConstants().treasury,
    packageId: PACKAGE_ID,
  };

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: suiAdapter,
      validId: makeSuiId(),
      otherId: makeSuiId({ networkRef: MAINNET_REF }),
      invalidAnchorId: makeSuiId({ networkRef: MAINNET_REF }),
      deployment,
      unknownDeployment: { ...deployment, treasury: MERCHANT },
      reader,
      validAddresses: ['0xb0b', MERCHANT].map((text) => ({
        text,
        network: TESTNET_REF,
        canonicalText: normalizeSuiAddress(text),
      })),
      invalidAddresses: [
        { text: 'not-an-address', expectedCode: 'ADDRESS_SHAPE' },
        { text: `0x${'1'.repeat(65)}`, expectedCode: 'ADDRESS_SHAPE' },
        { text: '0x0', expectedCode: 'ADDRESS_ZERO' },
      ],
      tokens: [{ reference: USDC_TYPE, standard: 'sui-coin' }],
      assets: [SUI, coinAsset(USDC_TYPE)],
    },
  );

  it('handles the ids of its family', () => {
    expect(createAdapterSet([suiAdapter]).forId(makeSuiId())).toBe(suiAdapter);
  });

  it('makes a reader that refuses an endpoint of another network', async () => {
    const reader = suiAdapter.createReader(node.graphqlUrl, { network: MAINNET_REF });
    await expect(reader.getObject(MERCHANT)).rejects.toThrow(
      new WrongNetworkError(node.url, 'sui:35834a8a', 'sui:4c78adac'),
    );
  });

  it('leaves the chain library and the sweep builder out of the light entry', async () => {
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
    const heavy = Object.keys(metafile.inputs).filter((file) => /@mysten|\/sweep|\/grpc/.test(file));
    expect(heavy).toEqual([]);
  });
});
