import { encodeId } from '@zkpay/core';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../../../chains/test/sui/fake-node.js';
import { MAINNET_REF, makeSuiId, type SuiIdOptions } from '../../../../chains/test/sui/payment.js';
import { runCli } from '../../../test/io.js';

const KEY = ['--key', 'env:SUI_KEY', '--yes'];
const textOf = (options?: SuiIdOptions) => encodeId(makeSuiId(options).fields);

describe('zkpay-recover with a Sui full node', () => {
  let node: FakeSuiNode;
  const readAddress = (more: readonly string[] = [], options?: SuiIdOptions) =>
    runCli(['address', textOf(options), '--rpc', node.url, ...more, '--json']);

  beforeEach(async () => {
    node = await FakeSuiNode.start();
  });
  afterEach(() => {
    node.close();
  });

  it('verifies the contract', async () => {
    const { exitCode, json } = await readAddress();
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ network: 'sui:testnet', anchorSource: 'chain' });
  });

  it('refuses a node of another network before it reads anything else', async () => {
    const { exitCode, json } = await readAddress([], { networkRef: MAINNET_REF });
    expect(exitCode).toBe(3);
    expect(json).toMatchObject({
      error: 'The RPC serves sui:testnet, not sui:mainnet. Nothing was sent.',
    });
    expect(node.requests.map(({ method }) => method)).toEqual(['GetServiceInfo']);
  });

  describe('that pruned the transaction which published the package', () => {
    beforeEach(() => {
      const { publish, publishDigest = '' } = node.chain;
      node.history.set(publishDigest, publish as Uint8Array);
      node.chain.publish = 'pruned';
    });

    it('takes it from the archive that --history-rpc names', async () => {
      const { exitCode } = await readAddress(['--history-rpc', node.historyUrl]);
      expect(exitCode).toBe(0);
      expect(node.countRequests('history')).toBe(1);
    });

    it('names both endpoints when neither has it', async () => {
      node.history.clear();
      const { exitCode, json } = await readAddress(['--history-rpc', node.historyUrl]);
      expect(exitCode).toBe(7);
      expect(json).toMatchObject({
        error: expect.stringMatching(/^The contract of this payment could not be checked: /) as string,
      });
    });
  });

  describe('a GraphQL --rpc', () => {
    const run = (command: string, more: readonly string[]) =>
      runCli([command, textOf(), '--rpc', node.graphqlUrl, ...more, '--json']);

    it('serves address and balances', async () => {
      expect(await run('address', [])).toMatchObject({ exitCode: 0 });
      expect(await run('balances', [])).toMatchObject({ exitCode: 0 });
    });

    it('cannot sweep, and says which ones can', async () => {
      const { exitCode, json } = await run('sweep', KEY);
      const suggestions = getPublicRpcs('sui:testnet').filter((url) => !url.includes('graphql'));
      expect(exitCode).toBe(1);
      for (const url of suggestions) {
        expect(json).toMatchObject({ error: expect.stringContaining(url) as string });
      }
    });

    it('needs no --history-rpc', async () => {
      expect(await run('address', ['--history-rpc', node.historyUrl])).toMatchObject({
        exitCode: 1,
        json: { error: expect.stringContaining('--history-rpc needs a gRPC --rpc') as string },
      });
    });
  });

  it('cannot deploy a contract again', async () => {
    const args = ['deploy-anchors', textOf(), '--rpc', node.url, '--key', 'env:SUI_KEY'];
    const { exitCode, err } = await runCli(args);
    expect(exitCode).toBe(1);
    expect(err).toContain('one Registry object');
    expect(node.requests).toEqual([]);
  });

  it('needs to know who signs an unsigned transaction', async () => {
    const args = ['sweep', textOf(), '--rpc', node.url, '--print-unsigned'];
    const { exitCode, err } = await runCli(args);
    expect(exitCode).toBe(1);
    expect(err).toContain('--print-unsigned needs --sender');
    expect(node.requests).toEqual([]);
  });
});
