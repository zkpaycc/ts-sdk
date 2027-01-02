import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SolanaCluster } from '../../test/solana/cluster.js';
import {
  writeAccount,
  writeClassicMint,
  writeToken2022Mint,
  writeTokenAccount,
} from '../../test/solana/litesvm-accounts.js';
import { MERCHANT, PYUSD_MINT, USDC_MINT } from '../../test/solana/payment.js';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';
import { createSolanaRpcReader } from './reader.js';
import { readSolanaTokenStandard } from './token-standard.js';

describe('readSolanaTokenStandard', () => {
  let cluster: SolanaCluster;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
  });
  afterEach(() => {
    cluster.close();
  });

  const read = (mint: string): Promise<string | null> =>
    readSolanaTokenStandard(mint, createSolanaRpcReader(cluster.url));

  it('names the program that holds the mint', async () => {
    writeClassicMint(cluster.svm, USDC_MINT);
    writeToken2022Mint(cluster.svm, PYUSD_MINT);

    await expect(read(USDC_MINT)).resolves.toBe('spl');
    await expect(read(PYUSD_MINT)).resolves.toBe('token-2022');
  });

  it('finds a mint with extensions', async () => {
    writeToken2022Mint(cluster.svm, PYUSD_MINT, new Uint8Array(68));

    await expect(read(PYUSD_MINT)).resolves.toBe('token-2022');
  });

  it.each([TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID])(
    'finds none for a token account of %s',
    async (tokenProgram) => {
      const account = { mint: PYUSD_MINT, owner: MERCHANT, amount: 1n, tokenProgram };
      writeTokenAccount(cluster.svm, USDC_MINT, account);

      await expect(read(USDC_MINT)).resolves.toBeNull();
    },
  );

  it('finds none for a token account with extensions', async () => {
    const tokenProgram = TOKEN_2022_PROGRAM_ID;
    const account = { mint: PYUSD_MINT, owner: MERCHANT, amount: 1n, tokenProgram };
    writeTokenAccount(cluster.svm, USDC_MINT, { ...account, tlv: new Uint8Array(4) });

    await expect(read(USDC_MINT)).resolves.toBeNull();
  });

  it('finds none where another program or nothing is', async () => {
    writeAccount(cluster.svm, USDC_MINT, MERCHANT, new Uint8Array(82));

    await expect(read(USDC_MINT)).resolves.toBeNull();
    await expect(read(PYUSD_MINT)).resolves.toBeNull();
  });

  it('fails when the cluster cannot be read', async () => {
    cluster.intercept = () => ({ status: 503 });

    await expect(read(USDC_MINT)).rejects.toMatchObject({ name: 'TransportError' });
  });
});
