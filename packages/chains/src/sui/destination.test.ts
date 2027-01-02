import { DESTINATION_REFUSAL_CODES } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReadFailure } from '../../test/sui/fake-chain.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { MERCHANT } from '../../test/sui/payment.js';
import type { SuiReader } from '../types.js';
import { parseSuiAddress } from './address.js';
import { checkDestination } from './destination.js';
import { createSuiGrpcReader } from './grpc.js';
import { createSuiGraphqlReader } from './reader.js';

describe.each([
  ['GraphQL', ({ graphqlUrl }: FakeSuiNode) => createSuiGraphqlReader(graphqlUrl)],
  ['gRPC', ({ url }: FakeSuiNode) => createSuiGrpcReader(url, { network: 'testnet' })],
])('a destination on Sui over %s', (_transport, createReader) => {
  let node: FakeSuiNode;
  let reader: SuiReader;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    reader = createReader(node);
  });
  afterEach(() => {
    node.close();
  });

  it('is accepted when it is no object', async () => {
    node.chain.registry = null;
    await expect(checkDestination(parseSuiAddress(MERCHANT), reader)).resolves.toEqual({
      status: 'accepted',
    });
  });

  it('is refused when it is an object', async () => {
    await expect(checkDestination(parseSuiAddress(MERCHANT), reader)).resolves.toEqual({
      status: 'refused',
      code: DESTINATION_REFUSAL_CODES.isObject,
    });
  });

  it.each<ReadFailure>(['unavailable', 'HTTP 404'])(
    'stays unchecked when the read ends with "%s", and says why',
    async (failure) => {
      node.chain.registry = failure;
      await expect(checkDestination(parseSuiAddress(MERCHANT), reader)).resolves.toMatchObject({
        status: 'unchecked',
        reason: 'reader-failed',
        cause: expect.any(Error) as Error,
      });
    },
  );
});
