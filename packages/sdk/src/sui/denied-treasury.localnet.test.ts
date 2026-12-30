import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { digest } from '@zkpay/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HAS_SUI, START_TIMEOUT_MS, SuiNetwork } from '../../test/sui/local-network.js';
import { makeSuiPayment, type SuiPayment } from '../../test/sui/payment.js';
import { DenylistedCoin } from '../../test/sui/test-coin.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import { schemeConstants } from './index.js';
import { createSweepCalls, type SweepCalls } from './sweep-calls.js';

const EPOCH_MS = 10_000;
const { treasury } = schemeConstants();

describe.skipIf(!HAS_SUI)('while the issuer of a coin denies the treasury', () => {
  let network: SuiNetwork;
  let reader: SuiGrpcReader;
  let coin: DenylistedCoin;
  let merchant: string;
  let payment: SuiPayment;

  beforeAll(async () => {
    network = await SuiNetwork.start({ epochMs: EPOCH_MS });
    reader = createSuiGrpcReader(network.url, { network: 'localnet' });
    coin = await DenylistedCoin.issueOn(network);
    await coin.deny(treasury);
    await network.waitForNextEpoch();
  }, START_TIMEOUT_MS);
  afterAll(async () => {
    await network.stop();
  });
  beforeEach(async () => {
    merchant = Ed25519Keypair.generate().toSuiAddress();
    const { networkRef, registryId: registry } = network;
    const options = { networkRef, registry, destination: merchant, coinType: coin.type };
    payment = await makeSuiPayment(reader, options);
    const { address: to } = payment.deposit;
    await network.pay({ to, coin, coins: [10_000n], balance: 10_000n });
  });

  type AddCall = (calls: SweepCalls, transaction: Transaction) => Promise<void> | void;

  async function send(addCall: AddCall, { waiveFee = false } = {}) {
    const transaction = new Transaction();
    if (waiveFee) coin.waiveFeeIfDenied(transaction);
    const calls = createSweepCalls(transaction, {
      packageId: network.packageId,
      registryId: network.registryId,
      destination: merchant,
      digest: digest(payment.id.payload),
    });
    await addCall(calls, transaction);
    await network.run(transaction);
  }

  it.each<[string, AddCall]>([
    [
      'a sweep of coins',
      async (calls) => {
        calls.sweepCoins(coin.type, await reader.listCoins(payment.deposit.address, coin.type));
      },
    ],
    [
      'a sweep of the address balance',
      (calls) => {
        calls.sweepBalance(coin.type);
      },
    ],
    [
      'a direct payment',
      (calls, transaction) => {
        const supply = transaction.object(coin.supply);
        calls.pay(coin.type, transaction.splitCoins(supply, [10_000n]));
      },
    ],
  ])('%s needs the waiver, and then pays the merchant everything', async (_name, addCall) => {
    await expect(send(addCall)).rejects.toThrow('AddressDeniedForCoin');

    await send(addCall, { waiveFee: true });

    await expect(network.readBalance(merchant, coin.type)).resolves.toBe(10_000n);
    await expect(network.readBalance(treasury, coin.type)).resolves.toBe(0n);
  });
});
