import {
  address,
  compileTransaction,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import {
  writeClassicMint,
  writeTokenAccount,
} from '../../test/solana/litesvm-accounts.js';
import { MERCHANT, PYUSD_MINT, USDC_MINT, makeSolanaPayment, tokenAsset } from '../../test/solana/payment.js';
import { decodeSolanaPubkeyRaw, formatSolanaAddress } from './address.js';
import { decodeSolanaPaymentReceipt, prepareSolanaPayment, type SolanaRpcLike } from './pay.js';
import { deriveSolanaAta } from './pda.js';
import { TOKEN_PROGRAM_ID } from './programs.js';
import { createSolanaRpcReader } from './reader.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';
import { toTransactionMessage } from './transaction.js';

const TREASURY = SOLANA_1_SCHEME.treasury;

function makeRpc(cluster: SolanaCluster): SolanaRpcLike {
  return {
    request: async ({ method, params = [] }) => {
      if (method === 'getMultipleAccounts') {
        const [keys] = params as [readonly string[]];
        const value = keys.map((key) => {
          const info = cluster.svm.getAccount(address(key));
          if (!info.exists) return null;
          return {
            lamports: Number(info.lamports),
            owner: info.programAddress,
            data: [Buffer.from(info.data).toString('base64'), 'base64'] as const,
          };
        });
        return { value };
      }
      if (method === 'getMinimumBalanceForRentExemption') {
        const [len] = params as [number];
        return Number(cluster.svm.minimumBalanceForRentExemption(BigInt(len)));
      }
      const res = await fetch(cluster.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const body = (await res.json()) as { result?: unknown; error?: { message: string } };
      if (body.error !== undefined) throw new Error(body.error.message);
      return body.result;
    },
  };
}

describe('Solana atomic pay on LiteSVM', () => {
  let cluster: SolanaCluster;
  let rpc: SolanaRpcLike;

  beforeAll(async () => {
    cluster = await SolanaCluster.start();
    rpc = makeRpc(cluster);
  });
  afterAll(() => {
    cluster.close();
  });

  it('settles native SOL via pay_native and decodes receipt without double counting', async () => {
    const payment = await makeSolanaPayment(createSolanaRpcReader(cluster.url));
    const payer = await generateKeyPairSigner();
    cluster.give(payer.address, 50_000_000n);
    const rentMin = cluster.svm.minimumBalanceForRentExemption(0n);
    cluster.give(MERCHANT, rentMin);
    cluster.give(TREASURY, rentMin);

    const amount = 2_000_000n;
    const plan = await prepareSolanaPayment({
      id: payment.id,
      anchor: payment.anchor,
      payer: payer.address,
      payerSigner: payer,
      amount,
      rpc,
    });
    expect(plan.executionMode).toBe('direct-settle');
    expect(plan.kind).toBe('pay-native');
    expect(plan.wireBytesLength).not.toBeNull();
    expect(plan.wireBytesLength ?? 9999).toBeLessThanOrEqual(1232);

    const msg = toTransactionMessage(
      {
        family: 'solana',
        payload: {
          programAddress: address(PROGRAM_ID),
          feePayer: payer,
          digest: new Uint8Array(32),
          instructions: plan.instructions,
        },
        summary: { deposit: payment.deposit.address, destination: MERCHANT, assets: [] },
      },
      { blockhash: cluster.svm.latestBlockhash(), lastValidBlockHeight: 1000n },
    );
    const signed = await signTransactionMessageWithSigners(msg);
    const meta = cluster.svm.sendTransaction(signed);
    const logs = 'meta' in meta ? meta.meta().logs() : meta.logs();
    expect(cluster.coinBalance(payment.deposit.address)).toBe(0n);
    expect(cluster.coinBalance(MERCHANT)).toBe(rentMin + 1_990_000n);
    expect(cluster.coinBalance(TREASURY)).toBe(rentMin + 10_000n);

    const decoded = decodeSolanaPaymentReceipt({ logs }, { programId: PROGRAM_ID });
    expect(decoded.settlements).toEqual([
      {
        kind: 'swept',
        deposit: payment.deposit.address,
        destination: MERCHANT,
        mint: null,
        merchantAmount: 1_990_000n,
        feeAmount: 10_000n,
        feeTo: 'treasury',
      },
    ]);
    expect(decoded.credits).toEqual([
      { to: payment.deposit.address, mint: null, amount: 2_000_000n },
    ]);

    const decodedFiltered = decodeSolanaPaymentReceipt(
      { logs },
      { programId: PROGRAM_ID, deposit: payment.deposit.address },
    );
    expect(decodedFiltered.credits).toEqual([
      { to: payment.deposit.address, mint: null, amount: 2_000_000n },
    ]);

    const otherDecoded = decodeSolanaPaymentReceipt(
      { logs },
      { programId: PROGRAM_ID, deposit: payer.address },
    );
    expect(otherDecoded.settlements).toEqual([]);
    expect(otherDecoded.credits).toEqual([]);
  });

  it('settles SPL token via pay_token with zero deposit ATA and flushes prior deposit balance', async () => {
    const tokenProgBytes = decodeSolanaPubkeyRaw(TOKEN_PROGRAM_ID);
    const mintBytes = decodeSolanaPubkeyRaw(USDC_MINT);
    const asset = tokenAsset(USDC_MINT);
    const payment = await makeSolanaPayment(createSolanaRpcReader(cluster.url), {
      ...(asset.raw === null ? {} : { asset: asset.raw }),
    });
    const payer = await generateKeyPairSigner();
    cluster.give(payer.address, 50_000_000n);
    writeClassicMint(cluster.svm, USDC_MINT, 6);

    const payerAta = deriveSolanaAta(decodeSolanaPubkeyRaw(payer.address), tokenProgBytes, mintBytes).address;
    const depositAta = deriveSolanaAta(payment.deposit.raw, tokenProgBytes, mintBytes).address;
    const destAta = deriveSolanaAta(decodeSolanaPubkeyRaw(MERCHANT), tokenProgBytes, mintBytes).address;
    const treasuryAta = deriveSolanaAta(decodeSolanaPubkeyRaw(TREASURY), tokenProgBytes, mintBytes).address;

    writeTokenAccount(cluster.svm, payerAta, {
      mint: USDC_MINT,
      owner: payer.address,
      amount: 5_000_000n,
      tokenProgram: TOKEN_PROGRAM_ID,
    });
    writeTokenAccount(cluster.svm, treasuryAta, {
      mint: USDC_MINT,
      owner: TREASURY,
      amount: 0n,
      tokenProgram: TOKEN_PROGRAM_ID,
    });

    const plan = await prepareSolanaPayment({
      id: payment.id,
      anchor: payment.anchor,
      payer: payer.address,
      payerSigner: payer,
      amount: 1_000_000n,
      rpc,
    });
    expect(plan.kind).toBe('pay-token');
    expect(plan.createsDestinationAta).toBe(true);
    const msg = toTransactionMessage(
      {
        family: 'solana',
        payload: {
          programAddress: address(PROGRAM_ID),
          feePayer: payer,
          digest: new Uint8Array(32),
          instructions: plan.instructions,
        },
        summary: { deposit: payment.deposit.address, destination: MERCHANT, assets: [] },
      },
      { blockhash: cluster.svm.latestBlockhash(), lastValidBlockHeight: 1000n },
    );
    const signed = await signTransactionMessageWithSigners(msg);
    cluster.svm.sendTransaction(signed);
    expect(cluster.svm.getAccount(address(depositAta)).exists).toBe(false);
    expect(cluster.svm.getAccount(address(destAta)).exists).toBe(true);

    writeTokenAccount(cluster.svm, depositAta, {
      mint: USDC_MINT,
      owner: payment.deposit.address,
      amount: 200_000n,
      tokenProgram: TOKEN_PROGRAM_ID,
    });
    const flushPlan = await prepareSolanaPayment({
      id: payment.id,
      anchor: payment.anchor,
      payer: payer.address,
      payerSigner: payer,
      amount: 1_000_000n,
      rpc,
    });
    expect(flushPlan.executionMode).toBe('direct-settle');
    expect(flushPlan.wireSpecs.some((ix) => ix.data[0] === 1)).toBe(true);
    expect(flushPlan.wireSpecs.some((ix) => ix.data[0] === 3)).toBe(true);
    const compiled = compileTransaction(
      toTransactionMessage(
        {
          family: 'solana',
          payload: {
            programAddress: address(PROGRAM_ID),
            feePayer: payer,
            digest: new Uint8Array(32),
            instructions: flushPlan.instructions,
          },
          summary: { deposit: payment.deposit.address, destination: MERCHANT, assets: [] },
        },
        { blockhash: cluster.svm.latestBlockhash(), lastValidBlockHeight: 1000n },
      ),
    );
    expect(getBase64EncodedWireTransaction(compiled).length).toBeGreaterThan(0);
  });

  it('falls back to plain-transfer for amount <= 1, under-rent fresh destination, and oversized tx', async () => {
    const payment = await makeSolanaPayment(createSolanaRpcReader(cluster.url));
    const payer = await generateKeyPairSigner();

    const tiny = await prepareSolanaPayment({
      id: payment.id,
      anchor: payment.anchor,
      payer: payer.address,
      amount: 1n,
    });
    expect(tiny.executionMode).toBe('plain-transfer');

    const underRent = await prepareSolanaPayment({
      id: payment.id,
      anchor: payment.anchor,
      payer: payer.address,
      amount: 100_000n,
      destinationExists: false,
      rentMinimumEmpty: 890_880n,
    });
    expect(underRent.executionMode).toBe('plain-transfer');

    const pyusd = tokenAsset(PYUSD_MINT, 'token-2022');
    const tokenPayment = await makeSolanaPayment(createSolanaRpcReader(cluster.url), {
      ...(pyusd.raw === null ? {} : { asset: pyusd.raw }),
    });
    const hookExtras = Array.from({ length: 20 }, (_, i) => ({
      address: formatSolanaAddress(new Uint8Array(32).fill(i + 10)),
      isWritable: i % 2 === 0,
    }));
    const large = await prepareSolanaPayment({
      id: tokenPayment.id,
      anchor: tokenPayment.anchor,
      payer: payer.address,
      amount: 1_000_000n,
      priorDepositBalance: 50_000n,
      hookExtras,
    });
    expect(large.executionMode).toBe('plain-transfer');
  });
});
