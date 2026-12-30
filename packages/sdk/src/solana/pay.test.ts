import { AccountRole, address, generateKeyPairSigner, type KeyPairSigner } from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import {
  HOOK_EXTENSIONS,
  HOOK_PROGRAM,
  readTokenAmount,
  writeClassicMint,
  writeToken2022Mint,
  writeTokenAccount,
} from '../../test/solana/litesvm-accounts.js';
import {
  MERCHANT,
  PYUSD_MINT,
  TOKEN_PROGRAMS,
  USDC_MINT,
  hookAccounts,
  makeSolanaPayment,
  tokenAccountOf,
  type SolanaPayment,
} from '../../test/solana/payment.js';
import { formatSolanaAddress } from './address.js';
import { encodeSolanaAssetTerm, type SolanaTokenProgramKind } from './asset-term.js';
import { COMPUTE_BUDGET_PROGRAM } from './instructions.js';
import {
  decodeSolanaPaymentReceipt,
  prepareSolanaPayment,
  sendSolanaPayment,
  type PrepareSolanaPaymentParams,
  type SolanaPaymentPlan,
} from './pay.js';
import { ASSOCIATED_TOKEN_PROGRAM_ID, SYSTEM_PROGRAM_ID } from './programs.js';
import { createSolanaRpcReader, type FetchSolanaReader } from './reader.js';
import { schemeConstants } from './scheme.js';

const { treasury: TREASURY } = schemeConstants();
const USDC = encodeSolanaAssetTerm('token', USDC_MINT);
const PYUSD = encodeSolanaAssetTerm('token-2022', PYUSD_MINT);
const NEW_WALLET = formatSolanaAddress(new Uint8Array(32).fill(0x58));
const OTHER_TOKEN_ACCOUNT = formatSolanaAddress(new Uint8Array(32).fill(0x59));

describe('a Solana payment', () => {
  let cluster: SolanaCluster;
  let rpc: FetchSolanaReader;
  let payer: KeyPairSigner;

  beforeEach(async () => {
    cluster = await SolanaCluster.start();
    rpc = createSolanaRpcReader(cluster.url);
    payer = await generateKeyPairSigner();
    cluster.give(payer.address, 50_000_000n);
  });
  afterEach(() => {
    cluster.close();
  });

  function prepare(
    { id, anchor }: SolanaPayment,
    amount: bigint,
    options: Partial<PrepareSolanaPaymentParams> = { rpc },
  ): Promise<SolanaPaymentPlan> {
    return prepareSolanaPayment({ id, anchor, payer: payer.address, amount, ...options });
  }

  const send = (plan: SolanaPaymentPlan) => sendSolanaPayment({ plan, signer: payer, rpc });

  const programsOf = ({ instructions }: SolanaPaymentPlan) =>
    instructions.map(({ programAddress }) => programAddress);

  function tokenAccounts(mint: string, kind: SolanaTokenProgramKind, tlv?: Uint8Array) {
    const accountOf = (owner: string): string => tokenAccountOf(owner, mint, kind);
    return {
      give: (owner: string, amount: bigint, account = accountOf(owner)): void => {
        const fields = { mint, owner, amount, tokenProgram: TOKEN_PROGRAMS[kind] };
        writeTokenAccount(cluster.svm, account, { ...fields, ...(tlv === undefined ? {} : { tlv }) });
      },
      balanceOf: (owner: string): bigint => readTokenAmount(cluster.svm, accountOf(owner)),
    };
  }

  describe('in SOL', () => {
    let payment: SolanaPayment;
    let rent: bigint;

    beforeEach(async () => {
      payment = await makeSolanaPayment(rpc);
      rent = cluster.svm.minimumBalanceForRentExemption(0n);
      cluster.give(MERCHANT, rent);
      cluster.give(TREASURY, rent);
    });

    it('reaches the merchant in the transaction that pays the deposit', async () => {
      const plan = await prepare(payment, 2_000_000n);
      await send(plan);

      expect(plan).toMatchObject({ executionMode: 'direct-settle', kind: 'pay-native' });
      expect(programsOf(plan)).toEqual([COMPUTE_BUDGET_PROGRAM, SYSTEM_PROGRAM_ID, PROGRAM_ID]);
      expect(cluster.coinBalance(payment.deposit.address)).toBe(0n);
      expect(cluster.coinBalance(MERCHANT)).toBe(rent + 1_990_000n);
      expect(cluster.coinBalance(TREASURY)).toBe(rent + 10_000n);
    });

    it('takes along what already waits in the deposit', async () => {
      cluster.give(payment.deposit.address, 1_000_000n);

      await send(await prepare(payment, 2_000_000n));

      expect(cluster.coinBalance(payment.deposit.address)).toBe(0n);
      expect(cluster.coinBalance(MERCHANT)).toBe(rent + 2_985_000n);
      expect(cluster.coinBalance(TREASURY)).toBe(rent + 15_000n);
    });

    describe('to a wallet that is not there yet', () => {
      beforeEach(async () => {
        payment = await makeSolanaPayment(rpc, { destination: NEW_WALLET });
      });

      it('stays in the deposit while it is too small to open the wallet', async () => {
        const plan = await prepare(payment, rent);
        await send(plan);

        expect(plan).toMatchObject({ executionMode: 'plain-transfer', kind: 'plain-transfer' });
        expect(cluster.coinBalance(payment.deposit.address)).toBe(rent);
        expect(cluster.coinBalance(NEW_WALLET)).toBe(0n);
      });

      it('opens the wallet once the deposit holds enough', async () => {
        const fee = 3_296n;
        cluster.give(payment.deposit.address, rent);

        const plan = await prepare(payment, rent);
        await send(plan);

        expect(plan).toMatchObject({ executionMode: 'direct-settle', kind: 'pay-native' });
        expect(cluster.coinBalance(payment.deposit.address)).toBe(0n);
        expect(cluster.coinBalance(NEW_WALLET)).toBe(2n * rent - fee);
        expect(cluster.coinBalance(TREASURY)).toBe(rent + fee);
      });

      it('can be planned without a node from what the caller knows', async () => {
        const known = { destinationExists: false, rentMinimumEmpty: rent };
        const alone = await prepare(payment, rent, known);
        const onTop = await prepare(payment, rent, { ...known, priorDepositBalance: rent });

        expect(alone.executionMode).toBe('plain-transfer');
        expect(onTop.executionMode).toBe('direct-settle');
      });
    });

    describe('in a receipt', () => {
      let logs: readonly string[];

      beforeEach(async () => {
        const { signature } = await send(await prepare(payment, 2_000_000n));
        const landed = (await rpc.request({
          method: 'getTransaction',
          params: [signature, { maxSupportedTransactionVersion: 0 }],
        })) as { readonly meta: { readonly logMessages: readonly string[] } };
        logs = landed.meta.logMessages;
      });

      it('counts once', () => {
        const deposit = payment.deposit.address;
        const receipt = {
          settlements: [
            {
              kind: 'swept',
              deposit,
              destination: MERCHANT,
              mint: null,
              merchantAmount: 1_990_000n,
              feeAmount: 10_000n,
              feeTo: 'treasury',
            },
          ],
          credits: [{ to: deposit, mint: null, amount: 2_000_000n }],
        };
        const programId = PROGRAM_ID;
        expect(decodeSolanaPaymentReceipt({ logs }, { programId })).toEqual(receipt);
        expect(decodeSolanaPaymentReceipt({ logs }, { programId, deposit })).toEqual(receipt);
      });

      it('does not count for another deposit', () => {
        const other = { programId: PROGRAM_ID, deposit: payer.address };
        expect(decodeSolanaPaymentReceipt({ logs }, other)).toEqual({
          settlements: [],
          credits: [],
        });
      });
    });
  });

  describe('in USDC', () => {
    const { give, balanceOf } = tokenAccounts(USDC_MINT, 'token');
    let payment: SolanaPayment;

    beforeEach(async () => {
      payment = await makeSolanaPayment(rpc, { asset: USDC });
      writeClassicMint(cluster.svm, USDC_MINT);
      give(payer.address, 5_000_000n);
      give(TREASURY, 0n);
    });

    it('opens the account of the merchant and none for the deposit', async () => {
      const plan = await prepare(payment, 1_000_000n);
      await send(plan);

      const depositAccount = address(tokenAccountOf(payment.deposit.address, USDC_MINT));
      expect(plan).toMatchObject({ kind: 'pay-token', createsDestinationAta: true });
      expect(programsOf(plan)).toEqual([
        COMPUTE_BUDGET_PROGRAM,
        ASSOCIATED_TOKEN_PROGRAM_ID,
        PROGRAM_ID,
      ]);
      expect(cluster.svm.getAccount(depositAccount).exists).toBe(false);
      expect(balanceOf(payer.address)).toBe(4_000_000n);
      expect(balanceOf(MERCHANT)).toBe(995_000n);
      expect(balanceOf(TREASURY)).toBe(5_000n);
    });

    it('takes along what already waits in the deposit', async () => {
      give(payment.deposit.address, 200_000n);

      await send(await prepare(payment, 1_000_000n));

      expect(balanceOf(payment.deposit.address)).toBe(0n);
      expect(balanceOf(MERCHANT)).toBe(1_194_000n);
      expect(balanceOf(TREASURY)).toBe(6_000n);
    });

    it('takes along what waits in another token account of the deposit', async () => {
      give(payment.deposit.address, 200_000n, OTHER_TOKEN_ACCOUNT);

      const options = { rpc, priorDepositTokenAccount: OTHER_TOKEN_ACCOUNT };
      await send(await prepare(payment, 1_000_000n, options));

      expect(readTokenAmount(cluster.svm, OTHER_TOKEN_ACCOUNT)).toBe(0n);
      expect(balanceOf(MERCHANT)).toBe(1_194_000n);
      expect(balanceOf(TREASURY)).toBe(6_000n);
    });

    it('can come from another token account of the payer', async () => {
      give(payer.address, 1_000_000n, OTHER_TOKEN_ACCOUNT);

      const options = { rpc, payerTokenAccount: OTHER_TOKEN_ACCOUNT };
      await send(await prepare(payment, 1_000_000n, options));

      expect(readTokenAmount(cluster.svm, OTHER_TOKEN_ACCOUNT)).toBe(0n);
      expect(balanceOf(payer.address)).toBe(5_000_000n);
      expect(balanceOf(MERCHANT)).toBe(995_000n);
    });

    it.each([
      ['only the fee of the network', {}, 5_000n],
      [
        'the priority fee that the caller sets as well',
        { computeUnitLimit: 50_000, computeUnitPriceMicroLamports: 2_000_000n },
        105_000n,
      ],
    ])('costs %s when the merchant has an account', async (_name, options, cost) => {
      give(MERCHANT, 0n);
      const before = cluster.coinBalance(payer.address);

      const plan = await prepare(payment, 1_000_000n, { rpc, ...options });
      await send(plan);

      expect(plan.createsDestinationAta).toBe(false);
      expect(before - cluster.coinBalance(payer.address)).toBe(cost);
    });

    it('reads the decimals of the mint for a plain transfer to the deposit', async () => {
      writeClassicMint(cluster.svm, USDC_MINT, 9);

      const plan = await prepare(payment, 1n);
      await send(plan);

      expect(plan.executionMode).toBe('plain-transfer');
      expect(balanceOf(payment.deposit.address)).toBe(1n);
    });

    it('asks for a fifth more compute units than the simulation used', async () => {
      cluster.intercept = ({ method }) =>
        method === 'simulateTransaction'
          ? { result: { value: { err: null, unitsConsumed: 30_000 } } }
          : undefined;
      const { computeUnitLimit } = await prepare(payment, 1_000_000n);
      expect(computeUnitLimit).toBe(36_000);
    });

    it('is not simulated when the caller does not want it', async () => {
      await prepare(payment, 1_000_000n, { rpc, simulate: false });
      expect(cluster.calls.map(({ method }) => method)).not.toContain('simulateTransaction');
    });
  });

  describe('in a token with a transfer hook', () => {
    const { give, balanceOf } = tokenAccounts(PYUSD_MINT, 'token-2022', HOOK_EXTENSIONS.account);
    const hookExtras = [HOOK_PROGRAM];
    let payment: SolanaPayment;

    beforeEach(async () => {
      payment = await makeSolanaPayment(rpc, { asset: PYUSD });
      writeToken2022Mint(cluster.svm, PYUSD_MINT, HOOK_EXTENSIONS.mint);
      give(payer.address, 5_000_000n);
      give(TREASURY, 0n);
    });

    it('gives the hook its accounts on the way to the merchant', async () => {
      await send(await prepare(payment, 1_000_000n, { rpc, hookExtras }));

      expect(balanceOf(MERCHANT)).toBe(995_000n);
      expect(balanceOf(TREASURY)).toBe(5_000n);
    });

    it('gives the hook its accounts, read-only, on the way to the deposit', async () => {
      const plan = await prepare(payment, 1n, { rpc, hookExtras });
      await send(plan);

      const hookAccount = { address: HOOK_PROGRAM, role: AccountRole.READONLY };
      expect(plan.executionMode).toBe('plain-transfer');
      expect(plan.wireSpecs.at(-1)?.accounts.at(-1)).toEqual(hookAccount);
      expect(balanceOf(payment.deposit.address)).toBe(1n);
    });

    it('goes to the deposit when its accounts do not fit into one transaction', async () => {
      cluster.intercept = ({ method }) =>
        method === 'simulateTransaction'
          ? { error: { code: -32_602, message: 'base64 encoded data too large: 1736 bytes' } }
          : undefined;
      const plan = await prepare(payment, 1_000_000n, {
        rpc,
        priorDepositBalance: 50_000n,
        hookExtras: hookAccounts(20),
      });
      expect(plan.executionMode).toBe('plain-transfer');
    });
  });

  it.each([
    ['SOL', undefined, [], 40_000],
    ['a token', USDC, [], 120_000],
    ['a token with a transfer hook', PYUSD, [HOOK_PROGRAM], 350_000],
  ])('in %s asks for enough compute units without a node', async (_name, asset, hookExtras, units) => {
    const payment = await makeSolanaPayment(rpc, asset === undefined ? {} : { asset });
    const { computeUnitLimit } = await prepare(payment, 1_000_000n, { hookExtras });
    expect(computeUnitLimit).toBe(units);
  });
});
