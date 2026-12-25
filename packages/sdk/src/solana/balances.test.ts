import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SolanaCluster } from '../../test/solana/cluster.js';
import { writeAccount, writeTokenAccount } from '../../test/solana/litesvm-accounts.js';
import {
  MERCHANT,
  PYUSD_MINT,
  SOL,
  USDC_MINT,
  makeSolanaPayment,
  tokenAsset,
  type SolanaPayment,
} from '../../test/solana/payment.js';
import { parseSolanaAddress } from './address.js';
import { readBalances } from './balances.js';
import { deriveSolanaAta } from './pda.js';
import { SYSTEM_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import { createSolanaRpcReader, type FetchSolanaReader } from './reader.js';

const USDC = tokenAsset(USDC_MINT);
const PYUSD = tokenAsset(PYUSD_MINT, 'token-2022');

describe('the balances of a deposit', () => {
  let cluster: SolanaCluster;
  let reader: FetchSolanaReader;
  let deposit: SolanaPayment['deposit'];

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
    reader = createSolanaRpcReader(cluster.url);
    ({ deposit } = await makeSolanaPayment(reader));
  });
  afterEach(() => {
    cluster.close();
  });

  function ataOf(mint: string, tokenProgram: string): string {
    const [program, mintBytes] = [tokenProgram, mint].map(parseSolanaAddress) as [
      Uint8Array,
      Uint8Array,
    ];
    return deriveSolanaAta(deposit.raw, program, mintBytes).address;
  }

  function giveTokens(account: string, mint: string, tokenProgram: string, amount: bigint): void {
    writeTokenAccount(cluster.svm, account, {
      mint,
      owner: deposit.address,
      amount,
      tokenProgram,
    });
  }

  it('are the SOL and the tokens of both token programs', async () => {
    const usdcAccount = ataOf(USDC_MINT, TOKEN_PROGRAM_ID);
    const pyusdAccount = ataOf(PYUSD_MINT, TOKEN_2022_PROGRAM_ID);
    cluster.give(deposit.address, 5_000_000n);
    giveTokens(usdcAccount, USDC_MINT, TOKEN_PROGRAM_ID, 25_000_000n);
    giveTokens(pyusdAccount, PYUSD_MINT, TOKEN_2022_PROGRAM_ID, 9_500_000n);

    await expect(readBalances(deposit, [SOL, USDC, PYUSD], reader)).resolves.toEqual([
      { asset: SOL, amount: 5_000_000n, account: deposit.address },
      { asset: USDC, amount: 25_000_000n, account: usdcAccount },
      { asset: PYUSD, amount: 9_500_000n, account: pyusdAccount },
    ]);
  });

  it('are zero before anybody paid', async () => {
    await expect(readBalances(deposit, [SOL, USDC], reader)).resolves.toMatchObject([
      { amount: 0n },
      { amount: 0n },
    ]);
  });

  it('leave out tokens in another account of the deposit', async () => {
    giveTokens(MERCHANT, USDC_MINT, TOKEN_PROGRAM_ID, 25_000_000n);
    await expect(readBalances(deposit, [USDC], reader)).resolves.toMatchObject([{ amount: 0n }]);
  });

  it('count no tokens when somebody sent SOL to the token account first', async () => {
    const account = ataOf(USDC_MINT, TOKEN_PROGRAM_ID);
    writeAccount(cluster.svm, account, SYSTEM_PROGRAM_ID, new Uint8Array());
    await expect(readBalances(deposit, [USDC], reader)).resolves.toMatchObject([{ amount: 0n }]);
  });

  it.each([
    ['SOL', SOL],
    ['a token', USDC],
  ])('fail when the cluster cannot say how much %s there is', async (_name, asset) => {
    cluster.intercept = () => ({ status: 503 });
    await expect(readBalances(deposit, [asset], reader)).rejects.toThrow('HTTP 503');
  });
});
