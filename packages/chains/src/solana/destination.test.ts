import { DESTINATION_REFUSAL_CODES } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import { encodeTokenAccount, writeAccount } from '../../test/solana/litesvm-accounts.js';
import { MERCHANT, USDC_MINT } from '../../test/solana/payment.js';
import { parseSolanaAddress } from './address.js';
import { checkDestination } from './destination.js';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './programs.js';
import { createSolanaRpcReader } from './reader.js';

const REFUSALS = DESTINATION_REFUSAL_CODES;

describe('the destination check on a cluster', () => {
  let cluster: SolanaCluster;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
  });
  afterEach(() => {
    cluster.close();
  });

  function check(destination = MERCHANT) {
    return checkDestination(parseSolanaAddress(destination), createSolanaRpcReader(cluster.url));
  }

  it('accepts a wallet that was never used', async () => {
    await expect(check()).resolves.toEqual({
      status: 'accepted',
      accountKind: 'eoa',
      funded: false,
    });
  });

  it('accepts a wallet that holds SOL', async () => {
    writeAccount(cluster.svm, MERCHANT, SYSTEM_PROGRAM_ID, new Uint8Array());
    await expect(check()).resolves.toEqual({
      status: 'accepted',
      accountKind: 'eoa',
      funded: true,
    });
  });

  it('refuses a program', async () => {
    await expect(check(PROGRAM_ID)).resolves.toEqual({
      status: 'refused',
      code: REFUSALS.executable,
      accountKind: 'contract',
      funded: true,
    });
  });

  it.each([TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID])(
    'refuses a token account of %s',
    async (tokenProgram) => {
      const data = encodeTokenAccount({ mint: USDC_MINT, owner: MERCHANT, amount: 0n });
      writeAccount(cluster.svm, MERCHANT, tokenProgram, data);
      await expect(check()).resolves.toEqual({
        status: 'refused',
        code: REFUSALS.tokenAccount,
        accountKind: 'contract',
        funded: true,
      });
    },
  );

  it('refuses an account that a program owns', async () => {
    writeAccount(cluster.svm, MERCHANT, ASSOCIATED_TOKEN_PROGRAM_ID, new Uint8Array(8));
    await expect(check()).resolves.toEqual({
      status: 'refused',
      code: REFUSALS.programOwned,
      accountKind: 'contract',
      funded: true,
    });
  });

  it('decides nothing when the cluster cannot be read, and says why', async () => {
    cluster.intercept = () => ({ status: 503 });
    await expect(check()).resolves.toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
      cause: { name: 'TransportError' },
    });
  });
});
