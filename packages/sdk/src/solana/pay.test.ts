import {
  AccountRole,
  address,
  assertIsTransactionWithinSizeLimit,
  createSolanaRpc,
  generateKeyPairSigner,
  isSignature,
  partiallySignTransaction,
  type Blockhash,
  type KeyPairSigner,
  type Nonce,
  type SignatureBytes,
  type TransactionModifyingSigner,
  type TransactionPartialSigner,
  type TransactionWithLifetime,
} from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardTo, startJsonRpcServer } from '../../test/json-rpc-server.js';
import { PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import {
  CPI_GUARD_EXTENSION,
  HOOK_EXTENSIONS,
  HOOK_PROGRAM,
  readTokenAmount,
  writeAccount,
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
import { PaymentRefusedError, TransportError, type PaymentRefusalReason } from '../errors.js';
import { formatSolanaAddress } from './address.js';
import { encodeSolanaAssetTerm, type SolanaTokenProgramKind } from './asset-term.js';
import {
  COMPUTE_BUDGET_PROGRAM,
  getCreateAssociatedTokenIdempotentInstruction,
  getSetComputeUnitPriceInstruction,
} from './instructions.js';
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
const PRIORITY = { computeUnitLimit: 50_000, computeUnitPriceMicroLamports: 2_000_000n };
const SPARE_UNITS = 50_000;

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
    options: Partial<PrepareSolanaPaymentParams> = {},
  ): Promise<SolanaPaymentPlan> {
    return prepareSolanaPayment({ id, anchor, payer: payer.address, amount, rpc, ...options });
  }

  const send = (plan: SolanaPaymentPlan) => sendSolanaPayment({ plan, signer: payer, rpc });

  function leavePayerWith(amount: bigint): void {
    writeAccount(cluster.svm, payer.address, SYSTEM_PROGRAM_ID, new Uint8Array());
    cluster.give(payer.address, amount);
  }

  async function expectRefusal(
    attempt: Promise<unknown>,
    reason: PaymentRefusalReason,
    message: string,
  ): Promise<void> {
    const refusal: unknown = await attempt.catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(PaymentRefusedError);
    expect(refusal).toHaveProperty('reason', reason);
    expect(refusal).toHaveProperty(
      'message',
      expect.stringContaining(`The network refuses this payment: ${message}`),
    );
  }

  function kitClient(): Pick<FetchSolanaReader, 'request'> {
    const kit = createSolanaRpc(cluster.url) as unknown as Readonly<
      Record<string, (...params: readonly unknown[]) => { send(): Promise<unknown> }>
    >;
    return {
      request: async ({ method, params }) => kit[method]?.(...(params as unknown[])).send(),
    };
  }

  async function readReceipt(signature: string) {
    const landed = await rpc.request({
      method: 'getTransaction',
      params: [signature, { maxSupportedTransactionVersion: 0 }],
    });
    const { meta } = landed as {
      readonly meta: {
        readonly logMessages: readonly string[];
        readonly computeUnitsConsumed: number;
      };
    };
    return meta;
  }

  const programsOf = ({ instructions }: SolanaPaymentPlan) =>
    instructions.map(({ programAddress }) => programAddress);

  function tokenAccounts(mint: string, kind: SolanaTokenProgramKind, tlv?: Uint8Array) {
    const accountOf = (owner: string): string => tokenAccountOf(owner, mint, kind);
    return {
      give: (
        owner: string,
        amount: bigint,
        { account = accountOf(owner), frozen = false } = {},
      ): void => {
        const fields = { mint, owner, amount, frozen, tokenProgram: TOKEN_PROGRAMS[kind] };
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

    describe('when the answer to the transaction is lost', () => {
      const unconfirmed = {
        name: 'PaymentUnconfirmedError',
        txHash: expect.toSatisfy(isSignature) as string,
        lastValidBlockHeight: 1_150n,
        cause: { name: 'TransportError' },
      };
      const sendAndLoseAnswer = (plan: SolanaPaymentPlan) => {
        const request: FetchSolanaReader['request'] = async (call) => {
          const answer = await rpc.request(call);
          if (call.method === 'sendTransaction') throw new TransportError('No answer from the RPC');
          return answer;
        };
        return sendSolanaPayment({ plan, signer: payer, rpc: { request } });
      };

      it.each(['processed', 'confirmed'] as const)('finds the payment once it is %s', async (status) => {
        cluster.confirmationStatus = status;

        const { signature } = await sendAndLoseAnswer(await prepare(payment, 2_000_000n));

        expect((await readReceipt(signature)).logMessages).not.toEqual([]);
        expect(cluster.coinBalance(MERCHANT)).toBe(rent + 1_990_000n);
      });

      describe('and the payment failed', () => {
        let plan: SolanaPaymentPlan;

        beforeEach(async () => {
          plan = await prepare(payment, 2_000_000n);
          cluster.intercept = ({ method }) => {
            if (method === 'sendTransaction') leavePayerWith(1_000_000n);
            return undefined;
          };
        });

        it.each(['confirmed', 'finalized'] as const)('says so and why once that is %s', async (status) => {
          cluster.confirmationStatus = status;

          await expect(sendAndLoseAnswer(plan)).rejects.toMatchObject({
            name: 'PaymentFailedError',
            message: expect.stringContaining('{"InstructionError":[1,{"Custom":1}]}') as string,
            cause: { context: { code: 1, index: 1 } },
          });
          expect(cluster.coinBalance(MERCHANT)).toBe(rent);
        });

        it('does not believe it before the network confirmed it', async () => {
          cluster.confirmationStatus = 'processed';

          await expect(sendAndLoseAnswer(plan)).rejects.toMatchObject(unconfirmed);
        });
      });

      it('names the signature of a payment that can still arrive', async () => {
        const plan = await prepare(payment, 2_000_000n);
        cluster.intercept = ({ method }) =>
          method === 'sendTransaction' ? 'connection lost' : undefined;

        await expect(send(plan)).rejects.toMatchObject(unconfirmed);
      });

      it.each<[string, TransactionWithLifetime['lifetimeConstraint']]>([
        [
          'a durable nonce',
          { nonce: NEW_WALLET as Nonce, nonceAccountAddress: address(OTHER_TOKEN_ACCOUNT) },
        ],
        [
          'a blockhash of its own, whose end Kit does not know',
          { blockhash: NEW_WALLET as Blockhash, lastValidBlockHeight: 2n ** 64n - 1n },
        ],
      ])('names no last block height when the wallet signs with %s', async (_label, lifetimeConstraint) => {
        const plan = await prepare(payment, 2_000_000n);
        const signer: TransactionModifyingSigner = {
          address: payer.address,
          modifyAndSignTransactions: (transactions) =>
            Promise.all(
              transactions.map(async (transaction) => {
                const signed = await partiallySignTransaction([payer.keyPair], transaction);
                assertIsTransactionWithinSizeLimit(signed);
                return { ...signed, lifetimeConstraint };
              }),
            ),
        };
        cluster.intercept = ({ method }) =>
          method === 'sendTransaction' ? 'connection lost' : undefined;

        await expect(sendSolanaPayment({ plan, signer, rpc })).rejects.toMatchObject({
          ...unconfirmed,
          lastValidBlockHeight: undefined,
        });
      });

      it('names the signature too when nobody can say what became of it', async () => {
        const plan = await prepare(payment, 2_000_000n);
        cluster.intercept = ({ method }) =>
          ['sendTransaction', 'getSignatureStatuses'].includes(method)
            ? 'connection lost'
            : undefined;

        await expect(send(plan)).rejects.toMatchObject(unconfirmed);
      });
    });

    describe('when it is sent again with the same blockhash', () => {
      let plan: SolanaPaymentPlan;

      beforeEach(async () => {
        plan = await prepare(payment, 2_000_000n);
      });

      it('pays once and names the same transaction', async () => {
        const first = await send(plan);

        await expect(send(plan)).resolves.toEqual(first);
        expect(cluster.coinBalance(MERCHANT)).toBe(rent + 1_990_000n);
      });

      it('does not pass for a payment that was never sent while its outcome is unknown', async () => {
        const { signature } = await send(plan);
        cluster.intercept = ({ method }) =>
          method === 'getSignatureStatuses' ? { result: { value: [null] } } : undefined;

        await expect(send(plan)).rejects.toMatchObject({
          name: 'PaymentUnconfirmedError',
          txHash: signature,
          lastValidBlockHeight: 1_150n,
        });
      });
    });

    describe('when the network would not take it any more', () => {
      const expired = { blockhash: NEW_WALLET as Blockhash, lastValidBlockHeight: 1n };

      it('is not sent without the money for it', async () => {
        const plan = await prepare(payment, 2_000_000n);
        leavePayerWith(1_000_000n);

        await expectRefusal(
          send(plan),
          'insufficient_funds',
          `the payer does not have enough (Program ${SYSTEM_PROGRAM_ID} failed: custom program error: 0x1)`,
        );
        expect(cluster.sent).toEqual([]);
      });

      it('is not sent with a signature that is wrong', async () => {
        const plan = await prepare(payment, 2_000_000n);
        const signature = new Uint8Array(64).fill(7) as SignatureBytes;
        const signer: TransactionPartialSigner = {
          address: payer.address,
          signTransactions: (transactions) =>
            Promise.resolve(transactions.map(() => ({ [payer.address]: signature }))),
        };

        await expectRefusal(
          sendSolanaPayment({ plan, signer, rpc }),
          'other',
          '"SignatureFailure"',
        );
        expect(cluster.sent).toEqual([]);
      });

      it('is not sent with a blockhash that has expired', async () => {
        const plan = await prepare(payment, 2_000_000n);

        await expectRefusal(
          sendSolanaPayment({ plan, signer: payer, rpc, lifetime: expired }),
          'expired',
          'it was signed too long ago ("BlockhashNotFound")',
        );
        expect(cluster.sent).toEqual([]);
      });

      describe('because the same transaction went out before its blockhash expired', () => {
        let sendAgain: () => ReturnType<typeof sendSolanaPayment>;

        beforeEach(async () => {
          const plan = await prepare(payment, 2_000_000n);
          const lifetime = {
            blockhash: cluster.svm.latestBlockhash(),
            lastValidBlockHeight: 1_150n,
          };
          sendAgain = () => sendSolanaPayment({ plan, signer: payer, rpc, lifetime });
        });

        it('finds the payment that arrived', async () => {
          const { signature } = await sendAgain();
          cluster.expireBlockhash();

          await expect(sendAgain()).resolves.toMatchObject({ signature });
          expect(cluster.sent).toHaveLength(1);
        });

        it('says so when that payment failed', async () => {
          cluster.beforeLanding = () => {
            leavePayerWith(1_000_000n);
          };
          await sendAgain();
          cluster.expireBlockhash();

          await expect(sendAgain()).rejects.toMatchObject({ name: 'PaymentFailedError' });
        });

        it('does not call it refused when no node says what became of it', async () => {
          await sendAgain();
          cluster.expireBlockhash();
          cluster.intercept = ({ method }) =>
            method === 'getSignatureStatuses' ? 'connection lost' : undefined;

          await expect(sendAgain()).rejects.toMatchObject({ name: 'PaymentUnconfirmedError' });
        });
      });

      it('is sent when only one of two nodes is behind and does not know the blockhash', async () => {
        const plan = await prepare(payment, 2_000_000n);
        const behind = await startJsonRpcServer((call) => {
          if (call.method === 'getLatestBlockhash') return { status: 503 };
          if (call.method !== 'simulateTransaction') return forwardTo(cluster.url, call);
          const { minContextSlot = 0 } = call.params[1] as { readonly minContextSlot?: number };
          return minContextSlot === cluster.slot
            ? { error: { code: -32_016, message: 'Minimum context slot has not been reached' } }
            : { result: { value: { err: 'BlockhashNotFound', logs: [] } } };
        });
        const nodes = createSolanaRpcReader([behind.url, cluster.url]);

        await sendSolanaPayment({ plan, signer: payer, rpc: nodes }).finally(() => {
          behind.close();
        });

        expect(cluster.coinBalance(MERCHANT)).toBe(rent + 1_990_000n);
      });

      it('is not sent to another network', async () => {
        const plan = await prepare(payment, 2_000_000n);
        const mainnet = createSolanaRpcReader(cluster.url, { genesisHash: USDC_MINT });

        await expect(
          sendSolanaPayment({ plan, signer: payer, rpc: mainnet, lifetime: expired }),
        ).rejects.toMatchObject({ name: 'WrongNetworkError' });
        expect(cluster.sent).toEqual([]);
      });
    });

    it('leaves the signing and the sending to a wallet that does both', async () => {
      const plan = await prepare(payment, 2_000_000n);
      const signAndSend = vi.fn(() => Promise.resolve('the signature of the wallet'));

      await expect(sendSolanaPayment({ plan, signAndSend })).resolves.toEqual({
        signature: 'the signature of the wallet',
        executionMode: 'direct-settle',
      });
      expect(signAndSend).toHaveBeenCalledExactlyOnceWith(plan);
      expect(cluster.sent).toEqual([]);
    });

    it.each([
      ['a signer', () => ({ rpc })],
      ['an RPC', () => ({ signer: payer })],
    ])('needs %s when no wallet sends it', async (_label, rest) => {
      const plan = await prepare(payment, 2_000_000n);

      await expect(sendSolanaPayment({ plan, ...rest() })).rejects.toMatchObject({
        name: 'SdkConfigError',
        message: 'sendSolanaPayment needs signAndSend, or a signer and an rpc',
      });
    });

    it('takes along what already waits in the deposit', async () => {
      cluster.give(payment.deposit.address, 1_000_000n);

      await send(await prepare(payment, 2_000_000n));

      expect(cluster.coinBalance(payment.deposit.address)).toBe(0n);
      expect(cluster.coinBalance(MERCHANT)).toBe(rent + 2_985_000n);
      expect(cluster.coinBalance(TREASURY)).toBe(rent + 15_000n);
    });

    it('is refused when the payer does not have that much', async () => {
      await expectRefusal(
        prepare(payment, 60_000_000n),
        'insufficient_funds',
        `the payer does not have enough (Program ${SYSTEM_PROGRAM_ID} failed: custom program error: 0x1)`,
      );
    });

    it('is refused when the payer has nothing at all', async () => {
      payer = await generateKeyPairSigner();

      await expectRefusal(
        prepare(payment, 2_000_000n),
        'insufficient_funds',
        'the payer does not have enough ("AccountNotFound")',
      );
    });

    it('is refused in the same way by the public nodes, which name it differently', async () => {
      const value = { err: 'InvalidAccountForFee', logs: [], unitsConsumed: 0 };
      cluster.intercept = ({ method }) =>
        method === 'simulateTransaction' ? { result: { value } } : undefined;

      await expectRefusal(
        prepare(payment, 2_000_000n),
        'insufficient_funds',
        'the payer does not have enough ("InvalidAccountForFee")',
      );
    });

    it('is refused when the priority fee alone is more than the payer has', async () => {
      payer = await generateKeyPairSigner();
      cluster.give(payer.address, 1_000_000n);

      await expectRefusal(
        prepare(payment, 1n, { computeUnitPriceMicroLamports: 20_000_000n }),
        'insufficient_funds',
        'the payer does not have enough ("InsufficientFundsForFee")',
      );
    });

    it("is refused through Kit's own client for the same reason", async () => {
      payer = await generateKeyPairSigner();
      cluster.give(payer.address, 2_000_000n + 5_000n + 1n);

      await expectRefusal(
        prepare(payment, 2_000_000n, { rpc: kitClient() }),
        'insufficient_funds',
        'the payer does not have enough ({"InsufficientFundsForRent":{"account_index":0}})',
      );
    });

    it.each([
      ['that the caller sets with a limit', PRIORITY],
      ['that the caller sets alone', { computeUnitPriceMicroLamports: 2_000_000n }],
    ])('is refused when the payer lacks the priority fee %s', async (_name, options) => {
      const networkFee = 5_000n;
      payer = await generateKeyPairSigner();
      cluster.give(payer.address, 2_000_000n + networkFee + rent);

      await expectRefusal(
        prepare(payment, 2_000_000n, options),
        'insufficient_funds',
        'the payer does not have enough ({"InsufficientFundsForRent":{"account_index":0}})',
      );
    });

    it('can take the last lamport of the payer for the amount and all fees', async () => {
      const priority = { computeUnitPriceMicroLamports: 2_000_000n };
      const { computeUnitLimit } = await prepare(payment, 2_000_000n, priority);
      const fees = 5_000n + 2n * BigInt(computeUnitLimit);
      payer = await generateKeyPairSigner();
      cluster.give(payer.address, 2_000_000n + fees);

      await send(await prepare(payment, 2_000_000n, priority));

      expect(cluster.coinBalance(payer.address)).toBe(0n);
      expect(cluster.coinBalance(MERCHANT)).toBe(rent + 1_990_000n);
    });

    describe('to a wallet that is not there yet', () => {
      beforeEach(async () => {
        payment = await makeSolanaPayment(rpc, { destination: NEW_WALLET });
      });

      it('is refused when it is too small to wait in the deposit', async () => {
        await expectRefusal(
          prepare(payment, rent - 1n),
          'amount_too_small',
          'the amount is too small for the account it goes to ({"InsufficientFundsForRent"',
        );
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

      it('pays the priority fee that the caller sets on the way to the deposit too', async () => {
        const before = cluster.coinBalance(payer.address);

        const plan = await prepare(payment, rent, PRIORITY);
        await send(plan);

        expect(plan.executionMode).toBe('plain-transfer');
        expect(before - cluster.coinBalance(payer.address)).toBe(rent + 105_000n);
      });
    });

    describe('in a receipt', () => {
      let logs: readonly string[];

      beforeEach(async () => {
        const { signature } = await send(await prepare(payment, 2_000_000n));
        ({ logMessages: logs } = await readReceipt(signature));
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

    it('leaves a single unit in the deposit, which cannot be split', async () => {
      give(payment.deposit.address, 1n);

      const plan = await prepare(payment, 1_000_000n);
      await send(plan);

      expect(programsOf(plan)).toEqual([
        COMPUTE_BUDGET_PROGRAM,
        ASSOCIATED_TOKEN_PROGRAM_ID,
        PROGRAM_ID,
      ]);
      expect(balanceOf(payment.deposit.address)).toBe(1n);
      expect(balanceOf(MERCHANT)).toBe(995_000n);
    });

    it('takes along what waits in another token account of the deposit', async () => {
      give(payment.deposit.address, 200_000n, { account: OTHER_TOKEN_ACCOUNT });

      const options = { priorDepositTokenAccount: OTHER_TOKEN_ACCOUNT };
      await send(await prepare(payment, 1_000_000n, options));

      expect(readTokenAmount(cluster.svm, OTHER_TOKEN_ACCOUNT)).toBe(0n);
      expect(balanceOf(MERCHANT)).toBe(1_194_000n);
      expect(balanceOf(TREASURY)).toBe(6_000n);
    });

    it('can come from another token account of the payer', async () => {
      give(payer.address, 1_000_000n, { account: OTHER_TOKEN_ACCOUNT });

      const options = { payerTokenAccount: OTHER_TOKEN_ACCOUNT };
      await send(await prepare(payment, 1_000_000n, options));

      expect(readTokenAmount(cluster.svm, OTHER_TOKEN_ACCOUNT)).toBe(0n);
      expect(balanceOf(payer.address)).toBe(5_000_000n);
      expect(balanceOf(MERCHANT)).toBe(995_000n);
    });

    it.each([
      ['only the fee of the network', {}, 5_000n],
      ['the priority fee that the caller sets as well', PRIORITY, 105_000n],
    ])('costs %s when the merchant has an account', async (_name, options, cost) => {
      give(MERCHANT, 0n);
      const before = cluster.coinBalance(payer.address);

      const plan = await prepare(payment, 1_000_000n, options);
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

    it.each([
      ['to the merchant', 1_000_000n],
      ['to the deposit', 1n],
    ])('has compute units to spare on the way %s', async (_way, amount) => {
      const plan = await prepare(payment, amount);
      const { signature } = await send(plan);

      const { computeUnitsConsumed } = await readReceipt(signature);
      expect(plan.computeUnitLimit).toBe(computeUnitsConsumed + SPARE_UNITS);
    });

    it('goes through when the wallet adds a price and checks of its own', async () => {
      const plan = await prepare(payment, 1_000_000n);
      const check = getCreateAssociatedTokenIdempotentInstruction({
        payer: payer.address,
        ata: address(tokenAccountOf(TREASURY, USDC_MINT)),
        owner: address(TREASURY),
        mint: address(USDC_MINT),
        tokenProgram: address(TOKEN_PROGRAMS.token),
      });
      const added = [getSetComputeUnitPriceInstruction(1n), check, check, check];

      await send({ ...plan, instructions: [...plan.instructions, ...added] });

      expect(balanceOf(MERCHANT)).toBe(995_000n);
    });

    it.each([undefined, null])(
      'asks for the most that is allowed when the node counts %s units',
      async (unitsConsumed) => {
        const value = { err: null, logs: [], unitsConsumed };
        cluster.intercept = ({ method }) =>
          method === 'simulateTransaction' ? { result: { value } } : undefined;

        const { computeUnitLimit } = await prepare(payment, 1_000_000n);

        expect(computeUnitLimit).toBe(1_400_000);
      },
    );

    it("can be planned through Kit's own client", async () => {
      await send(await prepare(payment, 1_000_000n, { rpc: kitClient() }));

      expect(balanceOf(MERCHANT)).toBe(995_000n);
    });

    it('is refused when the payer does not have that much', async () => {
      await expectRefusal(
        prepare(payment, 5_000_001n),
        'insufficient_funds',
        `the payer does not have enough (Program ${PROGRAM_ID} failed: custom program error: 0x7a6b0012)`,
      );
    });

    it('is refused on the way to the deposit when the payer has nothing', async () => {
      give(payer.address, 0n);

      await expectRefusal(
        prepare(payment, 1n),
        'insufficient_funds',
        `the payer does not have enough (Program ${TOKEN_PROGRAMS.token} failed: custom program error: 0x1)`,
      );
    });

    it('is refused when the payer has no account for the token', async () => {
      await expectRefusal(
        prepare(payment, 1_000_000n, { payerTokenAccount: OTHER_TOKEN_ACCOUNT }),
        'insufficient_funds',
        `the payer does not have enough (Program ${PROGRAM_ID} failed: custom program error: 0x7a6b0011)`,
      );
    });

    it('is refused when the payer cannot pay for the account of the merchant', async () => {
      const buyer = await generateKeyPairSigner();
      give(buyer.address, 5_000_000n);
      cluster.give(buyer.address, cluster.svm.minimumBalanceForRentExemption(0n) + 5_000n);
      payer = buyer;

      await expect(prepare(payment, 1_000_000n)).rejects.toMatchObject({ reason: 'insufficient_funds' });
    });

    it('is refused while the account of the merchant is frozen', async () => {
      give(MERCHANT, 0n, { frozen: true });

      await expectRefusal(
        prepare(payment, 1_000_000n),
        'destination_frozen',
        `the token account of the merchant is frozen (Program ${PROGRAM_ID} failed: custom program error: 0x7a6b0010)`,
      );
    });

    it('is refused while the account of the payer is frozen, with what the network says', async () => {
      give(payer.address, 5_000_000n, { frozen: true });

      await expectRefusal(
        prepare(payment, 1_000_000n),
        'other',
        `Program ${TOKEN_PROGRAMS.token} failed: custom program error: 0x11`,
      );
    });

    it('is refused on a network that does not know the token', async () => {
      payment = await makeSolanaPayment(rpc, { asset: PYUSD });

      await expectRefusal(
        prepare(payment, 1_000_000n),
        'unknown_token',
        `${PYUSD_MINT} is not a token on this network`,
      );
    });
  });

  it('goes to the deposit when the payer lets no program move the tokens', async () => {
    const payment = await makeSolanaPayment(rpc, { asset: PYUSD });
    const { give, balanceOf } = tokenAccounts(PYUSD_MINT, 'token-2022', CPI_GUARD_EXTENSION);
    writeToken2022Mint(cluster.svm, PYUSD_MINT);
    give(payer.address, 5_000_000n);

    const plan = await prepare(payment, 1_000_000n);
    await send(plan);

    expect(plan).toMatchObject({ executionMode: 'plain-transfer', createsDestinationAta: false });
    expect(balanceOf(payment.deposit.address)).toBe(1_000_000n);
    expect(balanceOf(MERCHANT)).toBe(0n);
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
      await send(await prepare(payment, 1_000_000n, { hookExtras }));

      expect(balanceOf(MERCHANT)).toBe(995_000n);
      expect(balanceOf(TREASURY)).toBe(5_000n);
    });

    it('gives the hook its accounts, read-only, on the way to the deposit', async () => {
      const plan = await prepare(payment, 1n, { hookExtras });
      await send(plan);

      const hookAccount = { address: HOOK_PROGRAM, role: AccountRole.READONLY };
      expect(plan.executionMode).toBe('plain-transfer');
      expect(plan.wireSpecs.at(-1)?.accounts.at(-1)).toEqual(hookAccount);
      expect(balanceOf(payment.deposit.address)).toBe(1n);
    });

    it('goes to the deposit when its accounts do not fit into one transaction', async () => {
      give(payment.deposit.address, 50_000n);

      const plan = await prepare(payment, 1_000_000n, {
        hookExtras: [HOOK_PROGRAM, ...hookAccounts(19)],
      });
      await send(plan);

      expect(plan.executionMode).toBe('plain-transfer');
      expect(balanceOf(payment.deposit.address)).toBe(1_050_000n);
    });
  });
});
