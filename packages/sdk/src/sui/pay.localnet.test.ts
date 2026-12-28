import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HAS_SUI, START_TIMEOUT_MS, SuiNetwork } from '../../test/sui/local-network.js';
import { makeSuiPayment } from '../../test/sui/payment.js';
import { TestCoin } from '../../test/sui/test-coin.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import {
  buildSuiPaymentTransaction,
  decodeSuiPaymentReceipt,
  sendSuiPayment,
} from './pay.js';

const TEST_TIMEOUT_MS = 60_000;

describe.skipIf(!HAS_SUI)('Sui atomic pay on localnet', { timeout: TEST_TIMEOUT_MS }, () => {
  let network: SuiNetwork;
  let reader: SuiGrpcReader;
  let merchant: string;

  beforeAll(async () => {
    network = await SuiNetwork.start();
    reader = createSuiGrpcReader(network.url, { network: 'localnet' });
  }, START_TIMEOUT_MS);
  afterAll(async () => {
    await network.stop();
  });
  beforeEach(() => {
    merchant = Ed25519Keypair.generate().toSuiAddress();
  });

  it('settles SUI with pay<T> coin funding and decodes receipt', async () => {
    const payer = await network.createWallet();
    const payment = await makeSuiPayment(reader, {
      networkRef: network.networkRef,
      registry: network.registryId,
      destination: merchant,
    });
    const amount = 2_000_000n;
    const plan = buildSuiPaymentTransaction({
      id: payment.id,
      anchor: payment.anchor,
      sender: payer.toSuiAddress(),
      amount,
    });
    expect(plan.executionMode).toBe('direct-settle');

    const sent = await sendSuiPayment({ plan, signer: payer, client: network.client });
    expect(sent.executionMode).toBe('direct-settle');
    await network.waitFor(sent.digest);

    const tx = await network.client.core.getTransaction({
      digest: sent.digest,
      include: { events: true, balanceChanges: true },
    });
    const executed = tx.Transaction ?? tx.FailedTransaction;
    const receipt = decodeSuiPaymentReceipt(
      {
        events: executed.events.map((e) => ({ type: e.eventType, bcs: e.bcs })),
        balanceChanges: executed.balanceChanges,
      },
      { packageId: network.packageId, deposit: payment.deposit.address },
    );
    expect(receipt.settlements).toHaveLength(1);
    expect(receipt.settlements[0]?.merchantAmount).toBe(1_990_000n);
    expect(receipt.settlements[0]?.feeAmount).toBe(10_000n);
    expect(receipt.credits.find((c) => c.to === payment.deposit.address)?.amount).toBe(amount);
  });

  it('settles SUI with SIP-58 Address Balance funding (pay_balance<T>)', async () => {
    const payer = await network.createWallet();
    await network.pay({ to: payer.toSuiAddress(), balance: 50_000_000n });
    const payment = await makeSuiPayment(reader, {
      networkRef: network.networkRef,
      registry: network.registryId,
      destination: merchant,
    });
    const plan = buildSuiPaymentTransaction({
      id: payment.id,
      anchor: payment.anchor,
      sender: payer.toSuiAddress(),
      amount: 1_000_000n,
      fundingMode: 'balance',
    });
    const sent = await sendSuiPayment({ plan, signer: payer, client: network.client });
    expect(sent.executionMode).toBe('direct-settle');
    await network.waitFor(sent.digest);

    const tx = await network.client.core.getTransaction({
      digest: sent.digest,
      include: { events: true, balanceChanges: true },
    });
    const executed = tx.Transaction ?? tx.FailedTransaction;
    const receipt = decodeSuiPaymentReceipt(
      {
        events: executed.events.map((e) => ({ type: e.eventType, bcs: e.bcs })),
        balanceChanges: executed.balanceChanges,
      },
      { packageId: network.packageId, deposit: payment.deposit.address },
    );
    expect(receipt.settlements[0]?.merchantAmount).toBe(995_000n);
    expect(receipt.settlements[0]?.feeAmount).toBe(5_000n);
  });

  it('flushes prior receiving coins and settles custom coin, and falls back to deposit on amount <= 1', async () => {
    const payer = await network.createWallet();
    const coin = await TestCoin.issueOn(network);
    const payment = await makeSuiPayment(reader, {
      networkRef: network.networkRef,
      registry: network.registryId,
      destination: merchant,
      coinType: coin.type,
    });
    await network.pay({ to: payer.toSuiAddress(), coins: [5_000_000n], coin });
    await network.pay({ to: payment.deposit.address, coins: [1_000_000n], coin });
    const prior = await reader.listCoins(payment.deposit.address, coin.type);

    const plan = buildSuiPaymentTransaction({
      id: payment.id,
      anchor: payment.anchor,
      sender: payer.toSuiAddress(),
      amount: 2_000_000n,
      priorReceivingCoins: prior,
    });
    const sent = await sendSuiPayment({ plan, signer: payer, client: network.client });
    await network.waitFor(sent.digest);
    const tx = await network.client.core.getTransaction({
      digest: sent.digest,
      include: { events: true, balanceChanges: true },
    });
    const executed = tx.Transaction ?? tx.FailedTransaction;
    const receipt = decodeSuiPaymentReceipt(
      {
        events: executed.events.map((e) => ({ type: e.eventType, bcs: e.bcs })),
        balanceChanges: executed.balanceChanges,
      },
      { packageId: network.packageId, deposit: payment.deposit.address },
    );
    expect(receipt.settlements).toHaveLength(2);

    const tinyPlan = buildSuiPaymentTransaction({
      id: payment.id,
      anchor: payment.anchor,
      sender: payer.toSuiAddress(),
      amount: 1n,
    });
    expect(tinyPlan.executionMode).toBe('plain-transfer');
    const tinySent = await sendSuiPayment({
      plan: tinyPlan,
      signer: payer,
      client: network.client,
    });
    expect(tinySent.executionMode).toBe('plain-transfer');
    await network.waitFor(tinySent.digest);
    const depositCoins = await reader.listCoins(payment.deposit.address, coin.type);
    expect(depositCoins.reduce((sum, c) => sum + c.balance, 0n)).toBe(1n);
  });
});
