import { encodeId, type UnsignedSweep } from '@zkpay/core';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeSuiNode } from '../../../../sdk/test/sui/fake-node.js';
import { MAINNET_REF, SUI, makeSuiId, type SuiIdOptions } from '../../../../sdk/test/sui/payment.js';
import type { Holding, Signer, Sweeper } from '../family.js';
import { planSweep } from '../../sweep/plan.js';
import { sendSweeps } from '../../sweep/send.js';
import { FAST_CLOCK, runCli } from '../../../test/io.js';
import { ReceiveConflictError } from './transaction.js';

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

describe('conflict retries after abort 3 of 0x2::transfer', () => {
  const asset = SUI;
  const holding: Holding = { asset, balances: [{ asset, amount: 100_000n, form: 'coin-objects' }] };
  const makeSweep = (amount: bigint): UnsignedSweep => ({
    family: 'sui',
    payload: {},
    summary: {
      deposit: '0x1',
      destination: '0x2',
      assets: [{ asset, amount, merchant: amount - 500n, fee: 500n }],
    },
  });
  const firstSweep = makeSweep(100_001n);
  const largestOnlySweep = makeSweep(100_000n);

  it('rebuilds and re-simulates with the retry sweep on a simulation conflict', async () => {
    const retryAfterConflict = vi.fn().mockResolvedValue(largestOnlySweep);
    const sweeper: Sweeper = {
      plan: vi.fn().mockResolvedValue([firstSweep]),
      simulate: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: 'abort 3', conflict: true })
        .mockResolvedValueOnce({ ok: true, outcome: null }),
      retryAfterConflict,
      exportUnsigned: vi.fn().mockResolvedValue([]),
      parseKey: vi.fn(),
    };

    const plan = await planSweep(sweeper, [holding], '0xsender');
    expect(retryAfterConflict).toHaveBeenCalledWith(firstSweep, '0xsender');
    expect(plan.leftOut).toEqual([]);
    expect(plan.steps).toEqual([
      { sweep: largestOnlySweep, expected: { swept: largestOnlySweep.summary.assets, open: [] } },
    ]);
  });

  it('retries when signing throws ReceiveConflictError', async () => {
    const retryAfterConflict = vi.fn().mockResolvedValue(largestOnlySweep);
    const outcome = { swept: largestOnlySweep.summary.assets, unconfirmed: [] };
    const signer: Signer = {
      address: '0xsender',
      sign: vi
        .fn()
        .mockRejectedValueOnce(new ReceiveConflictError('abort 3'))
        .mockResolvedValueOnce({
          id: 'tx-retry',
          waitMs: 1_000,
          send: () => Promise.resolve(),
          readStatus: () => Promise.resolve({ state: 'landed', result: outcome }),
        }),
    };

    const sent = await sendSweeps(
      [{ sweep: firstSweep, expected: { swept: firstSweep.summary.assets, open: [] } }],
      signer,
      { stderr: () => undefined, clock: FAST_CLOCK },
      retryAfterConflict,
    );
    expect(sent.problem).toBeUndefined();
    expect(sent.txHashes).toEqual(['tx-retry']);
    expect(sent.result.swept).toEqual(largestOnlySweep.summary.assets);
    expect(retryAfterConflict).toHaveBeenCalledWith(firstSweep, '0xsender');
  });

  it('retries when delivery fails with conflict: true', async () => {
    const retryAfterConflict = vi.fn().mockResolvedValue(largestOnlySweep);
    const outcome = { swept: largestOnlySweep.summary.assets, unconfirmed: [] };
    const signer: Signer = {
      address: '0xsender',
      sign: vi
        .fn()
        .mockResolvedValueOnce({
          id: 'tx-1',
          waitMs: 1_000,
          send: () => Promise.resolve(),
          readStatus: () =>
            Promise.resolve({ state: 'failed', reason: 'abort 3', conflict: true }),
        })
        .mockResolvedValueOnce({
          id: 'tx-2',
          waitMs: 1_000,
          send: () => Promise.resolve(),
          readStatus: () => Promise.resolve({ state: 'landed', result: outcome }),
        }),
    };

    const sent = await sendSweeps(
      [{ sweep: firstSweep, expected: { swept: firstSweep.summary.assets, open: [] } }],
      signer,
      { stderr: () => undefined, clock: FAST_CLOCK },
      retryAfterConflict,
    );
    expect(sent.problem).toBeUndefined();
    expect(sent.txHashes).toEqual(['tx-1', 'tx-2']);
    expect(sent.result.swept).toEqual(largestOnlySweep.summary.assets);
    expect(retryAfterConflict).toHaveBeenCalledWith(firstSweep, '0xsender');
  });

  it('stops cleanly when nothing remains after a conflict', async () => {
    const retryAfterConflict = vi.fn().mockResolvedValue(null);
    const sweeper: Sweeper = {
      plan: vi.fn().mockResolvedValue([firstSweep]),
      simulate: vi.fn().mockResolvedValue({ ok: false, error: 'abort 3', conflict: true }),
      retryAfterConflict,
      exportUnsigned: vi.fn().mockResolvedValue([]),
      parseKey: vi.fn(),
    };
    const plan = await planSweep(sweeper, [holding], '0xsender');
    expect(plan).toEqual({ steps: [], leftOut: [] });
  });

  it('bounds conflict retries so a persistent abort does not loop forever', async () => {
    const retryAfterConflict = vi.fn().mockResolvedValue(largestOnlySweep);
    const sweeper: Sweeper = {
      plan: vi.fn().mockResolvedValue([firstSweep]),
      simulate: vi.fn().mockResolvedValue({ ok: false, error: 'abort 3', conflict: true }),
      retryAfterConflict,
      exportUnsigned: vi.fn().mockResolvedValue([]),
      parseKey: vi.fn(),
    };
    const plan = await planSweep(sweeper, [holding], '0xsender');
    expect(retryAfterConflict).toHaveBeenCalledTimes(3);
    expect(plan.leftOut).toEqual([{ asset, reason: 'dry-run-failed', detail: 'abort 3' }]);
  });
});
