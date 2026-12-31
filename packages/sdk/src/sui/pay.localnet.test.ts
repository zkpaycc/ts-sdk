import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import type { SuiCoinObject } from '@zkpay/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HAS_SUI, START_TIMEOUT_MS, SuiNetwork } from '../../test/sui/local-network.js';
import { makeSuiPayment, type SuiIdOptions, type SuiPayment } from '../../test/sui/payment.js';
import { TestCoin } from '../../test/sui/test-coin.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import {
  buildSuiPaymentTransaction,
  decodeSuiPaymentReceipt,
  sendSuiPayment,
} from './pay.js';

const TEST_TIMEOUT_MS = 60_000;

describe.skipIf(!HAS_SUI)('a Sui payment on a local network', { timeout: TEST_TIMEOUT_MS }, () => {
  let network: SuiNetwork;
  let reader: SuiGrpcReader;
  let coin: TestCoin;
  let merchant: string;

  beforeAll(async () => {
    network = await SuiNetwork.connectOrStart();
    reader = createSuiGrpcReader(network.url, { network: 'localnet' });
    coin = await TestCoin.issueOn(network);
  }, START_TIMEOUT_MS);
  afterAll(async () => {
    await network.stop();
  });
  beforeEach(() => {
    merchant = Ed25519Keypair.generate().toSuiAddress();
  });

  function newPayment(options: SuiIdOptions = {}): Promise<SuiPayment> {
    const { networkRef, registryId: registry } = network;
    return makeSuiPayment(reader, { networkRef, registry, destination: merchant, ...options });
  }

  async function pay(
    { id, anchor, deposit }: SuiPayment,
    payer: Ed25519Keypair,
    amount: bigint,
    priorReceivingCoins: readonly SuiCoinObject[] = [],
  ) {
    const sender = payer.toSuiAddress();
    const plan = buildSuiPaymentTransaction({ id, anchor, sender, amount, priorReceivingCoins });
    const sent = await sendSuiPayment({ plan, signer: payer, client: network.client });
    await network.waitFor(sent.digest);
    const result = await network.client.core.getTransaction({
      digest: sent.digest,
      include: { events: true, balanceChanges: true },
    });
    const { events, balanceChanges } = result.Transaction ?? result.FailedTransaction;
    const receipt = decodeSuiPaymentReceipt(
      { events: events.map(({ eventType, bcs }) => ({ type: eventType, bcs })), balanceChanges },
      { packageId: network.packageId, deposit: deposit.address },
    );
    return { executionMode: sent.executionMode, ...receipt };
  }

  it('reaches the merchant at once and counts as paid to the deposit', async () => {
    const payment = await newPayment();
    const payer = await network.createWallet();

    const { executionMode, settlements, credits } = await pay(payment, payer, 2_000_000n);

    expect(executionMode).toBe('direct-settle');
    expect(settlements).toMatchObject([{ merchantAmount: 1_990_000n, feeAmount: 10_000n }]);
    expect(credits).toContainEqual(
      expect.objectContaining({ to: payment.deposit.address, amount: 2_000_000n }),
    );
    await expect(network.readBalance(merchant)).resolves.toBe(1_990_000n);
  });

  it('goes to the deposit when it is too small for a fee', async () => {
    const payment = await newPayment();

    const { executionMode, settlements } = await pay(payment, await network.createWallet(), 1n);

    expect(executionMode).toBe('plain-transfer');
    expect(settlements).toEqual([]);
    await expect(network.readBalance(payment.deposit.address)).resolves.toBe(1n);
  });

  it('can come from a wallet whose money is all in its address balance', async () => {
    const payer = Ed25519Keypair.generate();
    const to = payer.toSuiAddress();
    await network.pay({ to, balance: 1_000_000_000n }, { to, balance: 5_000_000n, coin });

    await pay(await newPayment(), payer, 1_000_000n);
    await pay(await newPayment({ coinType: coin.type }), payer, 1_000_000n);

    await expect(network.readBalance(merchant)).resolves.toBe(995_000n);
    await expect(network.readBalance(merchant, coin.type)).resolves.toBe(995_000n);
  });

  describe('of another coin', () => {
    let payer: Ed25519Keypair;
    let payment: SuiPayment;

    beforeEach(async () => {
      payer = await network.createWallet();
      payment = await newPayment({ coinType: coin.type });
      await network.pay({ to: payer.toSuiAddress(), coins: [5_000_000n], coin });
    });

    it('takes along the coins that already wait in the deposit', async () => {
      const deposit = payment.deposit.address;
      await network.pay({ to: deposit, coins: [1_000_000n], coin });

      const waiting = await reader.listCoins(deposit, coin.type);
      const { settlements } = await pay(payment, payer, 2_000_000n, waiting);

      expect(settlements).toHaveLength(2);
      await expect(network.readBalance(merchant, coin.type)).resolves.toBe(2_985_000n);
      await expect(network.readBalance(deposit, coin.type)).resolves.toBe(0n);
    });

    it('goes to the deposit when it is too small for a fee', async () => {
      const { executionMode, settlements } = await pay(payment, payer, 1n);

      expect(executionMode).toBe('plain-transfer');
      expect(settlements).toEqual([]);
      await expect(network.readBalance(payment.deposit.address, coin.type)).resolves.toBe(1n);
    });
  });
});
