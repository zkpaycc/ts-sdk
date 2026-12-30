import { readFileSync } from 'node:fs';
import {
  address,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  signTransactionMessageWithSigners,
  type Blockhash,
  type KeyPairSigner,
} from '@solana/kit';
import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SolanaCluster } from '../../test/solana/cluster.js';
import {
  readTokenAmount,
  writeAccount,
  writeClassicMint,
  writeToken2022Mint,
  writeTokenAccount,
  type TokenAccountFields,
} from '../../test/solana/litesvm-accounts.js';
import {
  MERCHANT,
  SOL,
  USDC_MINT,
  makeSolanaPayment,
  tokenAsset,
  type SolanaPayment,
} from '../../test/solana/payment.js';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import type { SolanaTokenProgramKind } from './asset-term.js';
import { deriveSolanaAta, findProgramAddressSync } from './pda.js';
import {
  BPF_LOADER_UPGRADEABLE_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './programs.js';
import {
  SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
  createSolanaRpcReader,
  type FetchSolanaReader,
} from './reader.js';
import { computeFreshDestinationMinimum } from './rent.js';
import { schemeConstants } from './scheme.js';
import {
  buildSweep,
  readSweepOutcome,
  simulateSweep,
  toTransactionMessage,
  type SolanaSweepAssetInput,
} from './sweep.js';

const MINT = USDC_MINT;
const { treasury: TREASURY } = schemeConstants();
const STRANGER = formatSolanaAddress(new Uint8Array(32).fill(0x56));
const TOKEN_ACCOUNT = formatSolanaAddress(new Uint8Array(32).fill(0x57));
const TOKEN_PROGRAMS = { token: TOKEN_PROGRAM_ID, 'token-2022': TOKEN_2022_PROGRAM_ID };
const AMOUNT = 1_000_000n;

describe('a sweep on a cluster', () => {
  let cluster: SolanaCluster;
  let reader: FetchSolanaReader;
  let sweeper: KeyPairSigner;
  let payment: SolanaPayment;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
    reader = createSolanaRpcReader(cluster.url);
    sweeper = await generateKeyPairSigner();
    payment = await makeSolanaPayment(reader);
    cluster.give(sweeper.address, 10_000_000_000n);
  });
  afterEach(() => {
    cluster.close();
  });

  function ataOf(owner: string, tokenProgram: string): string {
    const [ownerBytes, program, mint] = [owner, tokenProgram, MINT].map(parseSolanaAddress) as [
      Uint8Array,
      Uint8Array,
      Uint8Array,
    ];
    return deriveSolanaAta(ownerBytes, program, mint).address;
  }

  function useToken(
    kind: SolanaTokenProgramKind,
    mintTlv?: Uint8Array<ArrayBuffer>,
    accountTlv?: Uint8Array,
  ) {
    if (kind === 'token') writeClassicMint(cluster.svm, MINT);
    else writeToken2022Mint(cluster.svm, MINT, mintTlv);
    const tokenProgram = TOKEN_PROGRAMS[kind];
    const write = (account: string, fields: Pick<TokenAccountFields, 'owner' | 'amount' | 'frozen'>) => {
      writeTokenAccount(cluster.svm, account, {
        mint: MINT,
        tokenProgram,
        ...fields,
        ...(accountTlv === undefined ? {} : { tlv: accountTlv }),
      });
    };
    const accounts = {
      deposit: ataOf(payment.deposit.address, tokenProgram),
      merchant: ataOf(MERCHANT, tokenProgram),
      treasury: ataOf(TREASURY, tokenProgram),
    };
    write(accounts.treasury, { owner: TREASURY, amount: 0n });
    return {
      asset: tokenAsset(MINT, kind),
      accounts,
      write,
      amountIn: (account: string) => readTokenAmount(cluster.svm, account),
      fundDeposit: (account = accounts.deposit, frozen = false) => {
        write(account, { owner: payment.deposit.address, amount: AMOUNT, frozen });
      },
    };
  }

  function build(...assetDetails: readonly SolanaSweepAssetInput[]): UnsignedSweep {
    const assets = assetDetails.map(({ asset }) => asset);
    return buildSweep(payment.id, payment.anchor, assets, {
      sender: sweeper.address,
      sweeperSigner: sweeper,
      assetDetails,
    });
  }

  async function send(unsigned: UnsignedSweep): Promise<SweepOutcome> {
    const { blockhash, lastValidBlockHeight } = (
      (await reader.request({ method: 'getLatestBlockhash' })) as {
        value: { blockhash: Blockhash; lastValidBlockHeight: number };
      }
    ).value;
    const lifetime = { blockhash, lastValidBlockHeight: BigInt(lastValidBlockHeight) };
    const transaction = await signTransactionMessageWithSigners(
      toTransactionMessage(unsigned, lifetime),
    );
    await reader.request({
      method: 'sendTransaction',
      params: [getBase64EncodedWireTransaction(transaction), { encoding: 'base64' }],
    });
    const landed = (await reader.request({
      method: 'getTransaction',
      params: [
        getSignatureFromTransaction(transaction),
        {
          commitment: 'confirmed',
          encoding: 'base64',
          maxSupportedTransactionVersion: SOLANA_MAX_SUPPORTED_TRANSACTION_VERSION,
        },
      ],
    })) as { readonly meta: { readonly logMessages: readonly string[] } };
    return readSweepOutcome(unsigned, landed.meta.logMessages);
  }

  async function simulateAndSend(unsigned: UnsignedSweep): Promise<SweepOutcome> {
    const simulation = await simulateSweep(unsigned, reader);
    const outcome = await send(unsigned);
    expect(simulation).toEqual({ ok: true, outcome });
    return outcome;
  }

  describe('of SOL', () => {
    const rent = 329_600n;

    beforeEach(() => {
      cluster.give(TREASURY, rent);
    });

    it('pays the merchant and the fee', async () => {
      cluster.give(payment.deposit.address, 5_000_000n);

      await expect(simulateAndSend(build({ asset: SOL, amount: 5_000_000n }))).resolves.toEqual({
        swept: [{ asset: SOL, amount: 5_000_000n, merchant: 4_975_000n, fee: 25_000n }],
        unconfirmed: [],
      });
      expect(cluster.coinBalance(payment.deposit.address)).toBe(0n);
      expect(cluster.coinBalance(MERCHANT)).toBe(4_975_000n);
      expect(cluster.coinBalance(TREASURY)).toBe(rent + 25_000n);
    });

    it('is not reported when a new wallet would stay below rent', async () => {
      cluster.give(payment.deposit.address, rent);

      await expect(simulateAndSend(build({ asset: SOL, amount: rent }))).resolves.toEqual({
        swept: [],
        unconfirmed: [{ asset: SOL, reason: 'destination-below-rent' }],
      });
      expect(cluster.coinBalance(payment.deposit.address)).toBe(rent);
    });

    it('reaches a new wallet from the documented minimum on', async () => {
      const minimum = computeFreshDestinationMinimum(
        cluster.svm.minimumBalanceForRentExemption(0n),
      );
      cluster.give(payment.deposit.address, minimum);

      const { swept } = await simulateAndSend(build({ asset: SOL, amount: minimum }));

      expect(minimum).toBe(331_257n);
      expect(swept).toEqual([{ asset: SOL, amount: minimum, merchant: rent, fee: 1_657n }]);
    });

    it('has no record when the deposit is empty', async () => {
      await expect(simulateAndSend(build({ asset: SOL, amount: 5_000_000n }))).resolves.toEqual({
        swept: [],
        unconfirmed: [{ asset: SOL, reason: 'no-record' }],
      });
    });
  });

  describe.each(['token', 'token-2022'] as const)('of a %s mint', (kind) => {
    it('pays the merchant and the fee, and opens the account of the merchant', async () => {
      const { asset, accounts, amountIn, fundDeposit } = useToken(kind);
      fundDeposit();

      await expect(simulateAndSend(build({ asset, amount: AMOUNT }))).resolves.toEqual({
        swept: [{ asset, amount: AMOUNT, merchant: 995_000n, fee: 5_000n }],
        unconfirmed: [],
      });
      expect(amountIn(accounts.deposit)).toBe(0n);
      expect(amountIn(accounts.merchant)).toBe(995_000n);
      expect(amountIn(accounts.treasury)).toBe(5_000n);
    });

    it('takes the money from the account that the caller names', async () => {
      const { asset, accounts, amountIn, fundDeposit } = useToken(kind);
      fundDeposit();
      fundDeposit(TOKEN_ACCOUNT);

      const { swept } = await simulateAndSend(
        build({ asset, amount: AMOUNT, tokenAccount: TOKEN_ACCOUNT }),
      );

      expect(swept).toMatchObject([{ amount: AMOUNT }]);
      expect(amountIn(TOKEN_ACCOUNT)).toBe(0n);
      expect(amountIn(accounts.deposit)).toBe(AMOUNT);
      expect(amountIn(accounts.merchant)).toBe(995_000n);
    });

    it('is not reported when the account of the deposit is frozen', async () => {
      const { asset, accounts, amountIn, fundDeposit } = useToken(kind);
      fundDeposit(accounts.deposit, true);

      await expect(simulateAndSend(build({ asset, amount: AMOUNT }))).resolves.toEqual({
        swept: [],
        unconfirmed: [{ asset, reason: 'deposit-token-account-frozen' }],
      });
      expect(amountIn(accounts.deposit)).toBe(AMOUNT);
    });

    it('is not reported when the account of the merchant is frozen', async () => {
      const { asset, accounts, write, fundDeposit } = useToken(kind);
      fundDeposit();
      write(accounts.merchant, { owner: MERCHANT, amount: 0n, frozen: true });

      await expect(simulateAndSend(build({ asset, amount: AMOUNT }))).resolves.toMatchObject({
        swept: [],
        unconfirmed: [{ reason: 'destination-frozen' }],
      });
    });

    it('has no record when the account does not exist', async () => {
      const { asset } = useToken(kind);
      await expect(simulateAndSend(build({ asset, amount: AMOUNT }))).resolves.toEqual({
        swept: [],
        unconfirmed: [{ asset, reason: 'no-record' }],
      });
    });

    it('fails when the account belongs to somebody else', async () => {
      const { asset, write } = useToken(kind);
      write(TOKEN_ACCOUNT, { owner: STRANGER, amount: AMOUNT });
      const unsigned = build({ asset, amount: AMOUNT, tokenAccount: TOKEN_ACCOUNT });

      await expect(simulateSweep(unsigned, reader)).resolves.toEqual({
        ok: false,
        error: expect.stringMatching(/Custom program error: #7 .*custom program error: 0x7/) as string,
      });
      await expect(send(unsigned)).rejects.toMatchObject({ code: 'RPC', rpcCode: -32_002 });
    });
  });

  it('reports each asset of one transaction on its own', async () => {
    const { asset, accounts, fundDeposit } = useToken('token');
    fundDeposit(accounts.deposit, true);
    cluster.give(payment.deposit.address, 5_000_000n);

    const outcome = await simulateAndSend(
      build({ asset, amount: AMOUNT }, { asset: SOL, amount: 5_000_000n }),
    );
    expect(outcome).toMatchObject({
      swept: [{ asset: SOL, amount: 5_000_000n }],
      unconfirmed: [{ asset, reason: 'deposit-token-account-frozen' }],
    });
  });

  it('fails when nobody paid for the transaction', async () => {
    const broke = await generateKeyPairSigner();
    const unsigned = buildSweep(payment.id, payment.anchor, [SOL], { sender: broke.address });
    await expect(simulateSweep(unsigned, reader)).resolves.toEqual({
      ok: false,
      error: 'Attempt to debit an account but found no record of a prior credit.',
    });
  });

  it('fails when the node finds the transaction invalid', async () => {
    const message = 'base64 encoded transaction too large: 1696 bytes';
    cluster.intercept = () => ({ error: { code: -32_602, message } });
    await expect(simulateSweep(build({ asset: SOL, amount: 1n }), reader)).resolves.toEqual({
      ok: false,
      error: expect.stringContaining(message) as string,
    });
  });

  it.each([
    ['is behind', { error: { code: -32_005, message: 'Node is behind by 42 slots' } }],
    ['does not answer', { status: 503 }],
  ])('throws when the node %s', async (_name, reply) => {
    cluster.intercept = () => reply;
    await expect(simulateSweep(build({ asset: SOL, amount: 1n }), reader)).rejects.toThrow();
  });

  describe('of a Token-2022 mint with extensions', () => {
    const TRANSFER_FEE_CONFIG = 1;
    const TRANSFER_FEE_AMOUNT = 2;
    const TRANSFER_HOOK = 14;
    const TRANSFER_HOOK_ACCOUNT = 15;

    function tlv(type: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
      const out = new Uint8Array(4 + body.length);
      const view = new DataView(out.buffer);
      view.setUint16(0, type, true);
      view.setUint16(2, body.length, true);
      out.set(body, 4);
      return out;
    }

    it('records what the token program was asked to move, before its own fee', async () => {
      const onePercent = new Uint8Array(108);
      const view = new DataView(onePercent.buffer);
      for (const offset of [72, 90]) {
        view.setBigUint64(offset + 8, 10_000_000n, true);
        view.setUint16(offset + 16, 100, true);
      }
      const { asset, accounts, amountIn, fundDeposit } = useToken(
        'token-2022',
        tlv(TRANSFER_FEE_CONFIG, onePercent),
        tlv(TRANSFER_FEE_AMOUNT, new Uint8Array(8)),
      );
      fundDeposit();

      const { swept } = await simulateAndSend(build({ asset, amount: AMOUNT }));

      expect(swept).toMatchObject([{ merchant: 995_000n, fee: 5_000n }]);
      expect(amountIn(accounts.merchant)).toBe(985_050n);
      expect(amountIn(accounts.treasury)).toBe(4_950n);
    });

    it('gives the transfer hook its accounts for both transfers', async () => {
      const hook = formatSolanaAddress(new Uint8Array(32).fill(0x48));
      const hookBytes = parseSolanaAddress(hook);
      cluster.svm.addProgram(
        address(hook),
        readFileSync(new URL('../../test/solana/fixtures/zkpay_test_hook.so', import.meta.url)),
      );
      const hookConfig = new Uint8Array(64);
      hookConfig.set(hookBytes, 32);
      const { asset, accounts, amountIn, fundDeposit } = useToken(
        'token-2022',
        tlv(TRANSFER_HOOK, hookConfig),
        tlv(TRANSFER_HOOK_ACCOUNT, new Uint8Array(1)),
      );
      fundDeposit();
      const hookAccountOf = (...seeds: readonly (string | Uint8Array)[]): string =>
        formatSolanaAddress(
          findProgramAddressSync(
            seeds.map((seed) => (typeof seed === 'string' ? new TextEncoder().encode(seed) : seed)),
            hookBytes,
          )[0],
        );
      const accountList = hookAccountOf('extra-account-metas', parseSolanaAddress(MINT));
      const counters = [accounts.merchant, accounts.treasury].map((account) =>
        hookAccountOf('hook-dest', parseSolanaAddress(account)),
      );
      writeAccount(cluster.svm, accountList, hook, encodeHookAccountList('hook-dest'));
      for (const counter of counters) writeAccount(cluster.svm, counter, hook, new Uint8Array(9));

      const outcome = await simulateAndSend(
        build({
          asset,
          amount: AMOUNT,
          hookExtras: [
            { address: hook, isWritable: false },
            { address: accountList, isWritable: false },
            ...counters.map((counter) => ({ address: counter, isWritable: true })),
          ],
        }),
      );

      expect(outcome.swept).toMatchObject([{ merchant: 995_000n, fee: 5_000n }]);
      expect(amountIn(accounts.merchant)).toBe(995_000n);
      expect(counters.map((counter) => readHookCounter(counter))).toEqual([
        { calls: 1, amount: 995_000n },
        { calls: 1, amount: 5_000n },
      ]);
    });

    function encodeHookAccountList(seed: string): Uint8Array {
      const EXECUTE = [0x69, 0x25, 0x65, 0xc5, 0x4b, 0xfb, 0x66, 0x1a];
      const PDA_OF_THE_HOOK = 1;
      const LITERAL_SEED = 1;
      const ACCOUNT_SEED = 3;
      const RECEIVING_ACCOUNT = 2;
      const data = new Uint8Array(51);
      const view = new DataView(data.buffer);
      data.set(EXECUTE);
      view.setUint32(8, 39, true);
      view.setUint32(12, 1, true);
      data.set([PDA_OF_THE_HOOK, LITERAL_SEED, seed.length, ...new TextEncoder().encode(seed)], 16);
      data.set([ACCOUNT_SEED, RECEIVING_ACCOUNT], 19 + seed.length);
      data[50] = 1;
      return data;
    }

    function readHookCounter(counter: string) {
      const account = cluster.svm.getAccount(address(counter));
      if (!account.exists) return undefined;
      const { data } = account;
      return {
        calls: data[0],
        amount: new DataView(data.buffer, data.byteOffset).getBigUint64(1, true),
      };
    }
  });
});

describe('readSweepOutcome on Solana', () => {
  let cluster: SolanaCluster;
  let unsigned: UnsignedSweep;
  let logs: readonly string[];
  const sweeper = STRANGER;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
    const reader = createSolanaRpcReader(cluster.url);
    const { id, anchor, deposit } = await makeSolanaPayment(reader);
    cluster.give(sweeper, 1_000_000_000n);
    cluster.give(deposit.address, 5_000_000n);
    writeAccount(cluster.svm, MERCHANT, SYSTEM_PROGRAM_ID, new Uint8Array());
    unsigned = buildSweep(id, anchor, [SOL], { sender: sweeper });
    await simulateSweep(unsigned, {
      request: async (call) => {
        const answer = (await reader.request(call)) as { value: { logs: readonly string[] } };
        logs = answer.value.logs;
        return answer;
      },
    });
  });
  afterEach(() => {
    cluster.close();
  });

  const noRecord = { swept: [], unconfirmed: [{ asset: SOL, reason: 'no-record' }] };

  function replaceField(index: number, bytes: Uint8Array): readonly string[] {
    return logs.map((line) => {
      if (!line.startsWith('Program data: ')) return line;
      return line.split(' ').with(index, Buffer.from(bytes).toString('base64')).join(' ');
    });
  }

  it('finds the record of the payment', () => {
    expect(readSweepOutcome(unsigned, logs).swept).toHaveLength(1);
  });

  it.each([
    ['another payment', 5],
    ['another merchant', 6],
  ])('takes no record about %s', (_name, field) => {
    const other = replaceField(field, new Uint8Array(32).fill(0xee));
    expect(readSweepOutcome(unsigned, other)).toEqual(noRecord);
  });

  it('takes no record that another program wrote', () => {
    const { programAddress } = unsigned.payload as { programAddress: string };
    const other = logs.map((line) => line.replace(programAddress, BPF_LOADER_UPGRADEABLE_ID));
    expect(readSweepOutcome(unsigned, other)).toEqual(noRecord);
  });

  it('says when the node cut the record off', () => {
    const cut = [
      ...logs.filter((line) => !line.startsWith('Program data: ')),
      'Log truncated',
    ];
    expect(readSweepOutcome(unsigned, cut)).toEqual({
      swept: [],
      unconfirmed: [{ asset: SOL, reason: 'records-truncated' }],
    });
  });
});
