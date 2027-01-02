import {
  address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  lamports,
} from '@solana/kit';
import { encodeId } from '@zkpay/core';
import {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createSolanaRpcReader,
  schemeConstants,
  type SolanaTokenProgramKind,
} from '@zkpay/chains/solana';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SolanaCluster } from '../../../../chains/test/solana/cluster.js';
import {
  readTokenAmount,
  writeAccount,
  writeClassicMint,
  writeToken2022Mint,
  writeTokenAccount,
  type TokenAccountFields,
} from '../../../../chains/test/solana/litesvm-accounts.js';
import {
  MERCHANT,
  SOL,
  TOKEN_PROGRAMS,
  USDC_MINT as MINT,
  makeSolanaPayment,
  tokenAccountOf,
  tokenAsset,
} from '../../../../chains/test/solana/payment.js';
import { runCli, type Person } from '../../../test/io.js';
import { makeSolanaWallet } from '../../../test/solana-wallet.js';

const WALLET = makeSolanaWallet();
const WITH_KEY: Person = { env: { SOL_KEY: WALLET.key } };
const STRANGER = makeSolanaWallet().address;
const TOKEN_ACCOUNT = makeSolanaWallet().address;
const OTHER_MINT = makeSolanaWallet().address;
const { treasury } = schemeConstants();

interface SweepJson {
  readonly txHashes: readonly string[];
  readonly unsigned: readonly string[];
}

let cluster: SolanaCluster;

beforeEach(async () => {
  cluster = await SolanaCluster.start();
  cluster.give(WALLET.address, 1_000_000_000n);
});
afterEach(() => {
  cluster.close();
});

async function newPayment(kind?: SolanaTokenProgramKind) {
  const { raw } = kind === undefined ? SOL : tokenAsset(MINT, kind);
  const reader = createSolanaRpcReader(cluster.url);
  const payment = await makeSolanaPayment(reader, raw === null ? {} : { asset: raw });
  return { id: encodeId(payment.id.fields), deposit: payment.deposit.address };
}

async function sweep(id: string, more: readonly string[] = [], person: Person = WITH_KEY) {
  const args = ['sweep', id, '--rpc', cluster.url, '--key', 'env:SOL_KEY', '--yes', '--json'];
  const run = await runCli([...args, ...more], person);
  return { ...run, json: run.json as SweepJson };
}

describe.each(['token', 'token-2022'] as const)('zkpay-recover with a %s mint', (kind) => {
  const tokenProgram = TOKEN_PROGRAMS[kind];
  const depositAccount = () => tokenAccountOf(deposit, MINT, kind);
  const merchantAccount = tokenAccountOf(MERCHANT, MINT, kind);
  const treasuryAccount = tokenAccountOf(treasury, MINT, kind);
  const fromAccount = ['--token-account', TOKEN_ACCOUNT];
  let id: string;
  let deposit: string;

  function fund(account: string, fields: Partial<TokenAccountFields> = {}): void {
    writeTokenAccount(cluster.svm, account, {
      ...{ mint: MINT, owner: deposit, amount: 1_000_000n, tokenProgram },
      ...fields,
    });
  }

  beforeEach(async () => {
    ({ id, deposit } = await newPayment(kind));
    (kind === 'token' ? writeClassicMint : writeToken2022Mint)(cluster.svm, MINT);
    fund(treasuryAccount, { owner: treasury, amount: 0n });
  });

  it('sweeps the token account of the payment and leaves every other one alone', async () => {
    fund(depositAccount());
    fund(TOKEN_ACCOUNT);

    const { exitCode, json } = await sweep(id);

    expect(exitCode).toBe(0);
    expect(json).toEqual({
      family: 'solana',
      network: 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
      depositAddress: deposit,
      destination: MERCHANT,
      assets: [
        {
          asset: tokenAsset(MINT, kind).caip19,
          decimals: null,
          amount: '1000000',
          merchant: '995000',
          fee: '5000',
        },
      ],
      unconfirmed: [],
      txHashes: [expect.any(String)],
    });
    expect(readTokenAmount(cluster.svm, depositAccount())).toBe(0n);
    expect(readTokenAmount(cluster.svm, merchantAccount)).toBe(995_000n);
    expect(readTokenAmount(cluster.svm, treasuryAccount)).toBe(5_000n);
    expect(readTokenAmount(cluster.svm, TOKEN_ACCOUNT)).toBe(1_000_000n);
  });

  it('sweeps only the account that --token-account names', async () => {
    cluster.give(deposit, 5_000_000n);
    fund(depositAccount());
    fund(TOKEN_ACCOUNT);

    const { exitCode, json } = await sweep(id, fromAccount);

    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ tokenAccount: TOKEN_ACCOUNT, assets: [{ merchant: '995000' }] });
    expect(readTokenAmount(cluster.svm, TOKEN_ACCOUNT)).toBe(0n);
    expect(readTokenAmount(cluster.svm, depositAccount())).toBe(1_000_000n);
    expect(cluster.coinBalance(deposit)).toBe(5_000_000n);
  });

  it('finds the token program of a mint that --asset names', async () => {
    const forSol = await newPayment();
    fund(tokenAccountOf(forSol.deposit, MINT, kind), { owner: forSol.deposit });
    const { exitCode, json } = await sweep(forSol.id, ['--asset', MINT]);
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ assets: [{ merchant: '995000' }] });
  });

  it.each([
    ['the account of the payment', () => depositAccount(), []],
    ['the named account', () => TOKEN_ACCOUNT, fromAccount],
  ])('sends nothing while %s is frozen', async (_name, account, options) => {
    fund(account(), { frozen: true });
    const { exitCode, json } = await sweep(id, options);
    expect(exitCode).toBe(5);
    expect(json).toMatchObject({
      assets: [],
      unconfirmed: [{ reason: 'deposit-token-account-frozen' }],
    });
    expect(cluster.sent).toEqual([]);
  });

  it('does not report a forward when the account froze before the transaction landed', async () => {
    fund(depositAccount());
    cluster.beforeLanding = () => {
      fund(depositAccount(), { frozen: true });
    };
    const { exitCode, json } = await sweep(id);
    expect(exitCode).toBe(6);
    expect(json).toMatchObject({
      assets: [],
      unconfirmed: [{ reason: 'deposit-token-account-frozen' }],
      txHashes: [expect.any(String)],
    });
    expect(readTokenAmount(cluster.svm, depositAccount())).toBe(1_000_000n);
  });

  it('does not report a forward when the account was empty before the transaction landed', async () => {
    fund(TOKEN_ACCOUNT);
    cluster.beforeLanding = () => {
      writeAccount(cluster.svm, TOKEN_ACCOUNT, SYSTEM_PROGRAM_ID, new Uint8Array());
    };
    const { exitCode, json } = await sweep(id, fromAccount);
    expect(exitCode).toBe(6);
    expect(json).toMatchObject({ assets: [], unconfirmed: [{ reason: 'no-record' }] });
  });

  it.each<[string, Partial<TokenAccountFields>, string]>([
    ['belongs to somebody else', { owner: STRANGER }, `belongs to ${STRANGER}, not to the payment address`],
    ['holds another token', { mint: OTHER_MINT }, `holds ${OTHER_MINT}, not ${MINT}`],
    [
      'belongs to the other token program',
      { tokenProgram: kind === 'token' ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID },
      `, not to ${tokenProgram}`,
    ],
  ])('refuses a --token-account that %s', async (_name, fields, problem) => {
    fund(TOKEN_ACCOUNT, fields);
    const { exitCode, json } = await sweep(id, fromAccount);
    expect(exitCode).toBe(1);
    expect(json).toMatchObject({ error: expect.stringContaining(problem) as string });
    expect(cluster.sent).toEqual([]);
  });

  it('refuses a --token-account that does not exist', async () => {
    const { exitCode, json } = await sweep(id, fromAccount);
    expect(exitCode).toBe(1);
    expect(json).toMatchObject({ error: '--token-account does not exist' });
  });

  it('sweeps SOL and the token, each in its own transaction', async () => {
    cluster.give(deposit, 5_000_000n);
    fund(depositAccount());

    const { exitCode, json } = await sweep(id);

    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      assets: [
        { asset: SOL.caip19, decimals: 9, amount: '5000000' },
        { asset: tokenAsset(MINT, kind).caip19, amount: '1000000' },
      ],
    });
    expect(new Set(json.txHashes).size).toBe(2);
    expect(cluster.coinBalance(MERCHANT)).toBe(5_000_000n);
  });

  it('sweeps the SOL when the token is frozen, and says so before and after', async () => {
    cluster.give(deposit, 5_000_000n);
    fund(depositAccount(), { frozen: true });
    const caip19 = tokenAsset(MINT, kind).caip19;

    const args = ['sweep', id, '--rpc', cluster.url, '--key', 'env:SOL_KEY'];
    const { exitCode, out, err } = await runCli(args, { ...WITH_KEY, answer: 'sweep' });

    const refusal = `${caip19}: not forwarded, the token account of the payment is frozen`;
    expect(exitCode).toBe(6);
    expect(err).toContain(`${SOL.caip19}: total=5000000`);
    expect(err).toContain(refusal);
    expect(out).toContain(refusal);
    expect(cluster.coinBalance(MERCHANT)).toBe(5_000_000n);
  });

  it('prints an unsigned transaction from exactly that account', async () => {
    fund(TOKEN_ACCOUNT);
    const args = ['sweep', id, '--rpc', cluster.url, ...fromAccount];
    const print = ['--print-unsigned', '--sender', WALLET.address, '--json'];

    const { exitCode, json } = await runCli([...args, ...print]);

    const [wire = ''] = (json as SweepJson).unsigned;
    const { messageBytes } = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
    const { staticAccounts } = getCompiledTransactionMessageDecoder().decode(messageBytes);
    expect(exitCode).toBe(0);
    expect(staticAccounts[0]).toBe(WALLET.address);
    expect(staticAccounts).toContain(TOKEN_ACCOUNT);
    expect(staticAccounts).not.toContain(depositAccount());
    expect(cluster.sent).toEqual([]);
  });
});

describe('zkpay-recover with SOL', () => {
  let id: string;
  let deposit: string;

  beforeEach(async () => {
    ({ id, deposit } = await newPayment());
  });

  function leaveDepositWith(amount: bigint): void {
    cluster.svm.setAccount({
      ...{ address: address(deposit), programAddress: address(SYSTEM_PROGRAM_ID) },
      ...{ lamports: lamports(amount), data: new Uint8Array(), space: 0n },
      executable: false,
    });
  }

  it('sends nothing when the merchant account would end below the rent minimum', async () => {
    leaveDepositWith(cluster.svm.minimumBalanceForRentExemption(0n) / 2n);

    const { exitCode, json } = await sweep(id);

    expect(exitCode).toBe(5);
    expect(json).toMatchObject({ unconfirmed: [{ reason: 'destination-below-rent' }] });
    expect(cluster.sent).toEqual([]);
  });

  describe('when the transaction does not land at once', () => {
    let failures: number;
    const failFirst = (method: string, count: number, reply: 'connection lost' | { status: number }) => {
      failures = count;
      cluster.intercept = (call) => {
        if (call.method !== method || failures === 0) return undefined;
        failures -= 1;
        return reply;
      };
    };

    beforeEach(() => {
      cluster.give(deposit, 5_000_000n);
    });

    it('sends the same transaction again until a node takes it', async () => {
      failFirst('sendTransaction', 2, 'connection lost');
      const { exitCode, json, err } = await sweep(id);
      expect(exitCode).toBe(0);
      expect(err).toBe(`Sending ${json.txHashes[0] ?? ''}`);
      expect(cluster.sent).toHaveLength(3);
      expect(new Set(cluster.sent).size).toBe(1);
    });

    it.each(['getSignatureStatuses', 'getTransaction'])('asks %s again after a failure', async (method) => {
      failFirst(method, 2, { status: 503 });
      expect(await sweep(id)).toMatchObject({
        exitCode: 0,
        json: { assets: [{ merchant: '5000000' }] },
      });
    });

    it('waits for a node that knows the transaction but cannot show it yet', async () => {
      let asked = 0;
      cluster.intercept = ({ method }) => {
        if (method !== 'getTransaction') return undefined;
        asked += 1;
        return asked < 3 ? { result: null } : undefined;
      };
      expect(await sweep(id)).toMatchObject({ exitCode: 0, json: { unconfirmed: [] } });
      expect(asked).toBe(3);
      expect(cluster.sent).toHaveLength(1);
    });

    it('reads a version 1 transaction when the node rejects older maxSupportedTransactionVersion values', async () => {
      cluster.transactionVersion = 1;
      const { exitCode, json } = await sweep(id);
      const getTxCall = cluster.calls.find(({ method }) => method === 'getTransaction');
      expect(exitCode).toBe(0);
      expect(json).toMatchObject({ assets: [{ merchant: '5000000' }], unconfirmed: [] });
      expect(getTxCall?.params[1]).toEqual({
        commitment: 'confirmed',
        encoding: 'base64',
        maxSupportedTransactionVersion: SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
      });
    });

    it('retries when getTransaction temporarily returns meta: null', async () => {
      let asked = 0;
      cluster.intercept = ({ method }) => {
        if (method !== 'getTransaction') return undefined;
        asked += 1;
        return asked < 3 ? { result: { meta: null } } : undefined;
      };
      expect(await sweep(id)).toMatchObject({
        exitCode: 0,
        json: { assets: [{ merchant: '5000000' }], unconfirmed: [] },
      });
      expect(asked).toBe(3);
    });

    it('does not believe an error before the network confirmed it', async () => {
      const failed = { err: 'AccountNotFound', confirmationStatus: 'processed' };
      let asked = 0;
      cluster.intercept = ({ method }) => {
        if (method !== 'getSignatureStatuses') return undefined;
        asked += 1;
        return asked === 1 ? { result: { value: [failed] } } : undefined;
      };
      expect(await sweep(id)).toMatchObject({ exitCode: 0, json: { unconfirmed: [] } });
    });

    it('says that the transaction failed on the chain, and why', async () => {
      cluster.beforeLanding = () => {
        writeAccount(cluster.svm, deposit, STRANGER, new Uint8Array());
      };
      const { exitCode, json } = await sweep(id);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [],
        unconfirmed: [{ asset: SOL.caip19, reason: 'transaction-failed' }],
        txHashes: [expect.any(String)],
        error: expect.stringMatching(/^The transaction \w+ failed: ./) as string,
      });
      expect(cluster.coinBalance(MERCHANT)).toBe(0n);
    });

    it('has nothing left to do when somebody else forwarded the money first', async () => {
      cluster.beforeLanding = () => {
        leaveDepositWith(0n);
      };
      const { exitCode, json } = await sweep(id);
      expect(exitCode).toBe(0);
      expect(json).toMatchObject({ assets: [], unconfirmed: [], txHashes: [expect.any(String)] });
    });

    it('does not report a forward for a transaction without logs', async () => {
      cluster.keepLogs = () => null;
      const { exitCode, json } = await sweep(id);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({ assets: [], unconfirmed: [{ reason: 'records-truncated' }] });
    });

    it('says that the logs were cut off', async () => {
      cluster.keepLogs = () => ['Log truncated'];
      const { exitCode, json } = await sweep(id);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({ assets: [], unconfirmed: [{ reason: 'records-truncated' }] });
    });

    it('stops once the network can no longer take the transaction', async () => {
      cluster.intercept = ({ method }) => {
        if (method !== 'sendTransaction') return undefined;
        cluster.blockHeight += 200;
        return { result: 'passed on, but never landed' };
      };
      const { exitCode, json } = await sweep(id);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        unconfirmed: [{ asset: SOL.caip19, reason: 'transaction-failed' }],
        txHashes: [expect.any(String)],
        error: expect.stringContaining('the network did not take it in time') as string,
      });
    });

    it('says that the node refused the transaction, and does not send the next one', async () => {
      const { id: both, deposit: owner } = await newPayment('token');
      const usdc = { mint: MINT, owner, amount: 1_000_000n, tokenProgram: TOKEN_PROGRAM_ID };
      cluster.give(owner, 5_000_000n);
      writeClassicMint(cluster.svm, MINT);
      writeTokenAccount(cluster.svm, tokenAccountOf(owner, MINT), usdc);
      cluster.intercept = ({ method }) =>
        method === 'sendTransaction'
          ? { error: { code: -32_002, message: 'Transaction simulation failed' } }
          : undefined;

      const { exitCode, json } = await sweep(both);

      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [],
        unconfirmed: [
          { asset: SOL.caip19, reason: 'transaction-refused' },
          { asset: tokenAsset(MINT).caip19, reason: 'not-sent' },
        ],
        txHashes: [expect.any(String)],
      });
    });
  });

  it('signs nothing when the RPC serves another cluster', async () => {
    const before = cluster.calls.length;
    cluster.intercept = ({ method }) =>
      method === 'getGenesisHash'
        ? { result: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d' }
        : undefined;
    const { exitCode, json } = await sweep(id);
    expect(exitCode).toBe(3);
    expect(json).toEqual({
      error:
        'The RPC serves solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp, not solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1. Nothing was sent.',
      exitCode: 3,
    });
    expect(cluster.calls.slice(before).map(({ method }) => method)).toEqual(['getGenesisHash']);
  });
});

describe('zkpay-recover balances on Solana', () => {
  const balances = (id: string, more: readonly string[] = []) =>
    runCli(['balances', id, '--rpc', cluster.url, ...more]);

  it('reads zero when the tokens sit in another account of the payment, and lists what happened', async () => {
    const { id, deposit } = await newPayment('token');
    const usdc = { mint: MINT, owner: deposit, amount: 1_000_000n, tokenProgram: TOKEN_PROGRAM_ID };
    writeClassicMint(cluster.svm, MINT);
    writeTokenAccount(cluster.svm, TOKEN_ACCOUNT, usdc);
    cluster.intercept = ({ method }) =>
      method === 'getSignaturesForAddress' ? { result: [{ signature: 'a signature' }] } : undefined;

    const { exitCode, json } = await balances(id, ['--asset', MINT, '--json']);

    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      balances: [
        {
          asset: tokenAsset(MINT).caip19,
          amount: '0',
          account: tokenAccountOf(deposit, MINT),
        },
      ],
      recentSignatures: ['a signature'],
    });
  });

  it('says when it could not read what happened', async () => {
    cluster.intercept = ({ method }) =>
      method === 'getSignaturesForAddress' ? { status: 503 } : undefined;
    const { id } = await newPayment();
    const { exitCode, out } = await balances(id);
    expect(exitCode).toBe(0);
    expect(out).toContain('The recent transactions could not be read: ');
    expect((await balances(id, ['--json'])).json).toMatchObject({ recentSignatures: null });
  });
});

describe('zkpay-recover with a program that is not the zkpay one', () => {
  let id: string;
  const readAddress = () => runCli(['address', id, '--rpc', cluster.url]);

  beforeEach(async () => {
    ({ id } = await newPayment());
  });

  it('says why nobody can deploy a missing one', async () => {
    cluster.intercept = ({ method }) =>
      method === 'getAccountInfo' ? { result: { value: null } } : undefined;
    const { exitCode, err } = await readAddress();
    expect(exitCode).toBe(3);
    expect(err).toContain('(not-deployed)');
    expect(err).toContain('only the key of that address could deploy it');
  });

  it('refuses one that somebody can still change', async () => {
    cluster.writeProgramData(new Uint8Array(64), STRANGER);
    const { exitCode, err } = await readAddress();
    expect(exitCode).toBe(3);
    expect(err).toContain('(upgradeable)');
  });
});
