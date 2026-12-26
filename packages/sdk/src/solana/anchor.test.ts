import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEPLOY_SLOT,
  PROGRAM_DATA_ID,
  PROGRAM_ELF,
  PROGRAM_ID,
  SolanaCluster,
  encodeProgram,
} from '../../test/solana/cluster.js';
import { writeAccount } from '../../test/solana/litesvm-accounts.js';
import { MERCHANT, makeSolanaId } from '../../test/solana/payment.js';
import { checkAnchor } from './anchor.js';
import { BPF_LOADER_UPGRADEABLE_ID, SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import { createSolanaRpcReader, type FetchSolanaReader } from './reader.js';
import { schemeConstants } from './scheme.js';

const MAINNET = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';

describe('the anchor check on a cluster', () => {
  let cluster: SolanaCluster;
  let reader: FetchSolanaReader;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
    reader = createSolanaRpcReader(cluster.url);
  });
  afterEach(() => {
    cluster.close();
  });

  it('confirms the program of the scheme', async () => {
    const id = makeSolanaId();
    await expect(checkAnchor(id, reader)).resolves.toMatchObject({
      status: 'verified',
      anchor: {
        anchor: id.fields.anchor,
        network: id.fields.networkRef,
        source: 'chain',
        constants: {
          programId: PROGRAM_ID,
          programData: PROGRAM_DATA_ID,
          deploySlot: String(DEPLOY_SLOT),
          treasury: schemeConstants().treasury,
          programHash: schemeConstants().programHash,
        },
      },
    });
  });

  it('allows zero bytes after the code, which a loader leaves there', async () => {
    cluster.writeProgram(Uint8Array.of(...PROGRAM_ELF, ...new Uint8Array(64)));
    await expect(checkAnchor(makeSolanaId(), reader)).resolves.toMatchObject({
      status: 'verified',
    });
  });

  it.each([
    [
      'a program that somebody can still change',
      'upgradeable',
      (local: SolanaCluster) => {
        local.writeProgram(PROGRAM_ELF, MERCHANT);
      },
    ],
    [
      'other code',
      'code-mismatch',
      (local: SolanaCluster) => {
        local.writeProgramData(PROGRAM_ELF.with(100, 0xff));
      },
    ],
    [
      'code that is cut off',
      'code-mismatch',
      (local: SolanaCluster) => {
        local.writeProgramData(PROGRAM_ELF.slice(0, 64));
      },
    ],
    [
      'code that lacks only its last zero byte, which the hash leaves out',
      'code-mismatch',
      (local: SolanaCluster) => {
        local.writeProgramData(PROGRAM_ELF.slice(0, -1));
      },
    ],
    [
      'an account of another program',
      'anchor-mismatch',
      ({ svm }: SolanaCluster) => {
        writeAccount(svm, PROGRAM_ID, SYSTEM_PROGRAM_ID, new Uint8Array());
      },
    ],
    [
      'an account that only looks like the program',
      'anchor-mismatch',
      ({ svm }: SolanaCluster) => {
        writeAccount(svm, PROGRAM_ID, TOKEN_PROGRAM_ID, encodeProgram(PROGRAM_DATA_ID));
      },
    ],
    [
      'a program whose code is elsewhere',
      'not-deployed',
      ({ svm }: SolanaCluster) => {
        writeAccount(svm, PROGRAM_ID, BPF_LOADER_UPGRADEABLE_ID, encodeProgram(MERCHANT));
      },
    ],
    [
      'a program whose code account is a program',
      'anchor-mismatch',
      ({ svm }: SolanaCluster) => {
        writeAccount(svm, PROGRAM_DATA_ID, BPF_LOADER_UPGRADEABLE_ID, encodeProgram(MERCHANT));
      },
    ],
  ])('refuses %s', async (_name, reason, change) => {
    change(cluster);
    await expect(checkAnchor(makeSolanaId(), reader)).resolves.toEqual({
      status: 'unsupported',
      reason,
    });
  });

  it('refuses an address without a program', async () => {
    await expect(checkAnchor(makeSolanaId({ program: MERCHANT }), reader)).resolves.toEqual({
      status: 'unsupported',
      reason: 'not-deployed',
    });
  });

  it('refuses another cluster', async () => {
    await expect(checkAnchor(makeSolanaId({ genesisHash: MAINNET }), reader)).resolves.toEqual({
      status: 'unsupported',
      reason: 'network-mismatch',
    });
  });

  it('refuses a scheme it does not know, without a read', async () => {
    await expect(checkAnchor(makeSolanaId({ scheme: 2 }), reader)).resolves.toEqual({
      status: 'unsupported',
      reason: 'unknown-scheme',
    });
    expect(cluster.calls).toEqual([]);
  });

  it('decides nothing when the cluster cannot be read', async () => {
    cluster.intercept = () => ({ status: 503 });
    await expect(checkAnchor(makeSolanaId(), reader)).resolves.toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: expect.objectContaining({ code: 'TRANSPORT' }) as Error,
    });
  });

  it('decides nothing without a reader', async () => {
    await expect(checkAnchor(makeSolanaId())).resolves.toEqual({
      status: 'unchecked',
      reason: 'no-reader',
    });
  });
});
