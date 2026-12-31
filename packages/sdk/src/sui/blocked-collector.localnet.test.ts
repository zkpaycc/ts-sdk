import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { digest } from '@zkpay/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HAS_SUI, START_TIMEOUT_MS, SuiNetwork } from '../../test/sui/local-network.js';
import { makeSuiPayment, type SuiPayment } from '../../test/sui/payment.js';
import { DenylistedCoin, TestCoin } from '../../test/sui/test-coin.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import { createSweepCalls, type SweepCalls } from './sweep-calls.js';

const EPOCH_MS = 10_000;
const TEST_TIMEOUT_MS = 60_000;

type AddCall = (calls: SweepCalls, transaction: Transaction) => Promise<void> | void;

describe.skipIf(!HAS_SUI)(
  'while the issuer of a coin blocks the address that collects the fees',
  { timeout: TEST_TIMEOUT_MS },
  () => {
    let network: SuiNetwork;
    let reader: SuiGrpcReader;
    let collector: Ed25519Keypair;
    let denylisted: DenylistedCoin;
    let freezable: TestCoin;

    beforeAll(async () => {
      network = await SuiNetwork.start({ epochMs: EPOCH_MS });
      reader = createSuiGrpcReader(network.url, { network: 'localnet' });
      collector = await network.createWallet();
      await giveCap(network.bank, collector);
      denylisted = await DenylistedCoin.issueOn(network);
      freezable = await TestCoin.issueOn(network);
      await denylisted.deny(collector.toSuiAddress());
      await freezable.freeze(collector.toSuiAddress());
      await network.waitForNextEpoch();
    }, START_TIMEOUT_MS);
    afterAll(async () => {
      await network.stop();
    });

    async function giveCap(from: Ed25519Keypair, to: Ed25519Keypair): Promise<void> {
      const transaction = new Transaction();
      transaction.transferObjects([network.feeCollectorCapId], to.toSuiAddress());
      await network.run(transaction, from);
    }

    describe.each<[string, () => DenylistedCoin | TestCoin]>([
      ['deny list', () => denylisted],
      ['freeze list', () => freezable],
    ])('on the %s', (_list, findCoin) => {
      let coin: DenylistedCoin | TestCoin;
      let merchant: string;
      let payment: SuiPayment;

      beforeEach(async () => {
        coin = findCoin();
        merchant = Ed25519Keypair.generate().toSuiAddress();
        const { networkRef, registryId: registry } = network;
        const options = { networkRef, registry, destination: merchant, coinType: coin.type };
        payment = await makeSuiPayment(reader, options);
        const { address: to } = payment.deposit;
        await network.pay({ to, coin, coins: [10_000n], balance: 10_000n });
      });

      async function send(addCall: AddCall): Promise<void> {
        const transaction = new Transaction();
        const calls = createSweepCalls(transaction, {
          packageId: network.packageId,
          registryId: network.registryId,
          destination: merchant,
          digest: digest(payment.id.payload),
        });
        await addCall(calls, transaction);
        await network.run(transaction);
      }

      const sweepBalance: AddCall = (calls) => {
        calls.sweepBalance(coin.type);
      };

      it.each<[string, AddCall]>([
        [
          'a sweep of coins',
          async (calls) => {
            calls.sweepCoins(coin.type, await reader.listCoins(payment.deposit.address, coin.type));
          },
        ],
        ['a sweep of the address balance', sweepBalance],
        [
          'a direct payment',
          (calls, transaction) => {
            const supply = transaction.object(coin.supply);
            calls.pay(coin.type, transaction.splitCoins(supply, [10_000n]));
          },
        ],
      ])('%s still pays the merchant', async (_name, addCall) => {
        await send(addCall);
        await expect(network.readBalance(merchant, coin.type)).resolves.toBe(9_950n);
      });

      it('the fees wait until another address has the cap', async () => {
        await send(sweepBalance);
        const blocked = collector.toSuiAddress();
        await expect(network.collectFees(blocked, coin.type, collector)).rejects.toThrow(
          /AddressDeniedForCoin|Frozen/,
        );

        const next = await network.createWallet();
        await giveCap(collector, next);
        await network.collectFees(next.toSuiAddress(), coin.type, next);
        await giveCap(next, collector);

        const collected = await network.readBalance(next.toSuiAddress(), coin.type);
        expect(collected).toBeGreaterThanOrEqual(50n);
      });
    });
  },
);
