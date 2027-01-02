import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { encodeId } from '@zkpay/core';
import { createSuiGrpcReader } from '@zkpay/chains/sui/grpc';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HAS_SUI, START_TIMEOUT_MS, SuiNetwork } from '../../../../chains/test/sui/local-network.js';
import { makeSuiPayment } from '../../../../chains/test/sui/payment.js';
import { DenylistedCoin, TestCoin } from '../../../../chains/test/sui/test-coin.js';
import { FAST_CLOCK, runCli } from '../../../test/io.js';

const EPOCH_MS = 10_000;
const TEST_TIMEOUT_MS = 60_000;

interface CoinPayment {
  readonly id: string;
  readonly merchant: string;
  readonly coinType: string;
}

describe.skipIf(!HAS_SUI)(
  'zkpay-recover while an issuer blocks whoever collects the fees',
  { timeout: TEST_TIMEOUT_MS },
  () => {
    let network: SuiNetwork;
    let secretKey: string;
    let denylisted: CoinPayment;
    let freezable: CoinPayment;

    beforeAll(async () => {
      network = await SuiNetwork.start({ epochMs: EPOCH_MS });
      secretKey = (await network.createWallet()).getSecretKey();
      const denylistedCoin = await DenylistedCoin.issueOn(network);
      const freezableCoin = await TestCoin.issueOn(network);
      denylisted = await payIn(denylistedCoin);
      freezable = await payIn(freezableCoin);

      const collector = network.bank.toSuiAddress();
      await denylistedCoin.deny(collector);
      await freezableCoin.freeze(collector);
      await network.waitForNextEpoch();
    }, START_TIMEOUT_MS);
    afterAll(async () => {
      await network.stop();
    });

    async function payIn(coin: DenylistedCoin | TestCoin): Promise<CoinPayment> {
      const merchant = Ed25519Keypair.generate().toSuiAddress();
      const payment = await makeSuiPayment(createSuiGrpcReader(network.url, { network: 'localnet' }), {
        ...{ networkRef: network.networkRef, registry: network.registryId },
        ...{ destination: merchant, coinType: coin.type },
      });
      const { address: to } = payment.deposit;
      await network.pay({ to, coin, coins: [10_000n], balance: 10_000n });
      return { id: encodeId(payment.id.fields), merchant, coinType: coin.type };
    }

    it.each<[string, () => CoinPayment]>([
      ['deny list', () => denylisted],
      ['freeze list', () => freezable],
    ])('sweeps a coin with a %s', async (_list, findPayment) => {
      const { id, merchant, coinType } = findPayment();
      const args = ['sweep', id, '--rpc', network.url, '--key', 'env:SUI_KEY', '--yes'];

      const { exitCode } = await runCli(args, { env: { SUI_KEY: secretKey } }, FAST_CLOCK);

      expect(exitCode).toBe(0);
      await expect(network.readBalance(merchant, coinType)).resolves.toBe(19_900n);
      await expect(network.collectFees(network.bank, coinType)).rejects.toThrow('AddressDeniedForCoin');
    });
  },
);
