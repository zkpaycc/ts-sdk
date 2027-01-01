import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { decodeId, encodeId } from '@zkpay/core';
import { SUI_NATIVE_COIN_TYPE } from '@zkpay/sdk/sui';
import { createSuiGrpcReader, type SuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  HAS_SUI,
  START_TIMEOUT_MS,
  SuiNetwork,
} from '../../../../sdk/test/sui/local-network.js';
import { makeSuiPayment } from '../../../../sdk/test/sui/payment.js';
import { TestCoin } from '../../../../sdk/test/sui/test-coin.js';
import { FAST_CLOCK, runCli, type Person } from '../../../test/io.js';

const TEST_TIMEOUT_MS = 60_000;

interface SweepJson {
  readonly assets: readonly unknown[];
  readonly txHashes: readonly string[];
  readonly unsigned: readonly string[];
}

describe.skipIf(!HAS_SUI)('zkpay-recover on a local Sui network', { timeout: TEST_TIMEOUT_MS }, () => {
  let network: SuiNetwork;
  let reader: SuiGrpcReader;
  let wallet: Ed25519Keypair;
  let withKey: Person;
  let merchant: string;
  let id: string;
  let deposit: string;

  beforeAll(async () => {
    network = await SuiNetwork.connectOrStart();
    reader = createSuiGrpcReader(network.url, { network: 'localnet' });
    wallet = await network.createWallet();
    withKey = { env: { SUI_KEY: wallet.getSecretKey() } };
  }, START_TIMEOUT_MS);
  afterAll(async () => {
    await network.stop();
  });

  async function newPayment(coinType?: string): Promise<void> {
    merchant = Ed25519Keypair.generate().toSuiAddress();
    const payment = await makeSuiPayment(reader, {
      ...{ networkRef: network.networkRef, registry: network.registryId, destination: merchant },
      ...(coinType === undefined ? {} : { coinType }),
    });
    id = encodeId(payment.id.fields);
    deposit = payment.deposit.address;
  }
  beforeEach(() => newPayment());

  async function run(command: string, more: readonly string[], person: Person = {}) {
    const args = [command, id, '--rpc', network.url, ...more, '--json'];
    const { exitCode, json, err } = await runCli(args, person, FAST_CLOCK);
    return { exitCode, json: json as SweepJson, err };
  }
  const sweep = (more: readonly string[] = [], person: Person = withKey) =>
    run('sweep', ['--key', 'env:SUI_KEY', '--yes', ...more], person);

  it('shows both forms that a balance can have, and sweeps them together', async () => {
    await network.pay({ to: deposit, coins: [6_000n, 4_001n], balance: 20_001n });

    const before = await run('balances', []);
    const { exitCode, json, err } = await sweep();

    expect(before.json).toMatchObject({
      balances: [
        { form: 'coin-objects', amount: '10001' },
        { form: 'address-balance', amount: '20001' },
      ],
    });
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      depositAddress: deposit,
      destination: merchant,
      assets: [{ amount: '30002', merchant: '29850', fee: '152' }],
      unconfirmed: [],
    });
    expect(json.txHashes).toHaveLength(1);
    expect(err).toBe(`Sending ${json.txHashes[0] ?? ''}`);
    await expect(network.readBalance(merchant)).resolves.toBe(29_850n);
    await expect(network.readBalance(deposit)).resolves.toBe(0n);
  });

  it('sweeps 600 coins in two transactions, and reports them as one amount', async () => {
    const coins = Array.from({ length: 600 }, (_, index) => BigInt(index + 1) * 1_000n);
    const total = coins.reduce((sum, coin) => sum + coin);
    await network.pay({ to: deposit, coins, balance: 777n });

    const { exitCode, json } = await sweep();

    expect(exitCode).toBe(0);
    expect(json.txHashes).toHaveLength(2);
    expect(json.assets).toMatchObject([{ amount: String(total + 777n) }]);
    await expect(network.readBalance(deposit)).resolves.toBe(0n);
    await expect(network.readBalance(merchant)).resolves.toBe(
      BigInt((json.assets[0] as { readonly merchant: string }).merchant),
    );
  });

  it('sweeps coins of one unit together', async () => {
    await network.pay({ to: deposit, coins: [1n, 1n, 1n] });

    const { exitCode, json } = await sweep();

    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ assets: [{ amount: '3' }], unconfirmed: [] });
    await expect(network.readBalance(deposit)).resolves.toBe(0n);
  });

  it('makes no transaction for a last coin that the contract leaves alone', async () => {
    const coins = [...Array.from({ length: 500 }, () => 1_000n), 1n];
    await network.pay({ to: deposit, coins });

    const { exitCode, json } = await sweep();

    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ assets: [{ amount: '500000' }], unconfirmed: [] });
    expect(json.txHashes).toHaveLength(1);
    await expect(network.readBalance(deposit)).resolves.toBe(1n);
  });

  it('prints one unsigned transaction and says how many have to wait for it', async () => {
    const coins = Array.from({ length: 501 }, () => 1_000n);
    await network.pay({ to: deposit, coins });

    const print = ['--print-unsigned', '--sender', wallet.toSuiAddress()];
    const { exitCode, json } = await run('sweep', print);

    expect(exitCode).toBe(0);
    expect(json).toMatchObject({ remaining: 1, txHashes: [] });
    expect(json.unsigned).toHaveLength(1);
    await network.run(Transaction.from(fromBase64(json.unsigned[0] ?? '')), wallet);
    await expect(network.readBalance(deposit)).resolves.toBe(1_000n);
  });

  describe('of a payment for a coin whose issuer can freeze it', () => {
    let coin: TestCoin;

    beforeAll(async () => {
      coin = await TestCoin.issueOn(network);
    });

    beforeEach(async () => {
      await newPayment(coin.type);
      await network.pay({ to: deposit, coins: [10_000n], coin }, { to: deposit, balance: 400n });
    });

    it('sweeps the coin and SUI, each in its own transaction', async () => {
      const { exitCode, json } = await sweep();
      expect(exitCode).toBe(0);
      expect(json.assets).toMatchObject([{ merchant: '398' }, { merchant: '9950' }]);
      expect(json.txHashes).toHaveLength(2);
      await expect(network.readBalance(merchant, coin.type)).resolves.toBe(9_950n);
    });

    it('sweeps SUI and names the coin while the merchant is frozen', async () => {
      await coin.freeze(merchant);
      const { exitCode, json } = await sweep();
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [{ merchant: '398' }],
        unconfirmed: [{ reason: 'dry-run-failed', detail: expect.any(String) as string }],
      });
      expect(json.txHashes).toHaveLength(1);
      await expect(network.readBalance(deposit, coin.type)).resolves.toBe(10_000n);
    });
  });

  it('ignores a coin sent as a party object and sweeps the normal coin', async () => {
    await network.pay({ to: deposit, coins: [5_000n], partyCoins: [7_000n] });

    const before = await run('balances', []);
    expect(before.json).toMatchObject({
      balances: [
        { form: 'coin-objects', amount: '5000' },
        { form: 'address-balance', amount: '0' },
      ],
    });

    const { exitCode, json } = await sweep();
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      assets: [{ amount: '5000', merchant: '4975', fee: '25' }],
      unconfirmed: [],
    });
    await expect(network.readBalance(merchant)).resolves.toBe(4_975n);
    await expect(network.readBalance(deposit)).resolves.toBe(7_000n);
  });

  describe('while a stranger sweeps coins of the same payment', () => {
    let stranger: Ed25519Keypair;

    const sweepAsStranger = async (amount: bigint): Promise<void> => {
      const coins = await reader.listCoins(deposit, SUI_NATIVE_COIN_TYPE);
      const coin = coins.find(({ balance }) => balance === amount);
      if (coin === undefined) throw new Error(`The payment has no coin of ${String(amount)}`);
      const transaction = new Transaction();
      network.sweepCallsFor(transaction, decodeId(id)).sweepCoins(SUI_NATIVE_COIN_TYPE, [coin]);
      await network.run(transaction, stranger);
    };

    /** The question comes after the plan and before the first transaction. */
    const sweepWhileStrangerTakes = (amount: bigint) =>
      run('sweep', ['--key', 'env:SUI_KEY'], {
        ...withKey,
        answer: async () => {
          await sweepAsStranger(amount);
          return 'sweep';
        },
      });

    beforeEach(async () => {
      stranger = await network.createWallet();
    });

    it('forwards the two coins that are left of three', async () => {
      await network.pay({ to: deposit, coins: [60_000n, 40_000n, 20_000n] });

      const { exitCode, json, err } = await sweepWhileStrangerTakes(40_000n);

      expect(exitCode).toBe(0);
      expect(err).toContain('Somebody else forwards this payment too. Checking what is left.');
      expect(json).toMatchObject({ assets: [{ amount: '80000' }], unconfirmed: [] });
      await expect(network.readBalance(deposit)).resolves.toBe(0n);
      await expect(network.readBalance(merchant)).resolves.toBe(119_400n);
    });

    it('has nothing left to do when the stranger forwarded everything', async () => {
      await network.pay({ to: deposit, coins: [60_000n] });

      const { exitCode, json } = await sweepWhileStrangerTakes(60_000n);

      expect(exitCode).toBe(0);
      expect(json).toMatchObject({ assets: [], unconfirmed: [], txHashes: [] });
      await expect(network.readBalance(merchant)).resolves.toBe(59_700n);
    });

    it('forwards the payment and ends while the stranger keeps sweeping small coins', async () => {
      const coin = await TestCoin.issueOn(network);
      await newPayment(coin.type);
      const dust = Array.from({ length: 200 }, () => 2n);
      await network.pay({ to: deposit, coins: [100_000n, ...dust] });
      await network.pay({ to: deposit, coins: [70_000n], coin });
      const isOver = new AbortController();
      const keepSweeping = async (): Promise<void> => {
        while (!isOver.signal.aborted) await sweepAsStranger(2n).catch(() => undefined);
      };
      const attack = keepSweeping();

      await sweep().finally(() => {
        isOver.abort();
      });
      await attack;

      await expect(network.readBalance(merchant, coin.type)).resolves.toBe(69_650n);
      await expect(network.readBalance(merchant)).resolves.toBeGreaterThanOrEqual(99_500n);
    });

    it('ends well when the stranger sweeps with the same tool at the same moment', async () => {
      await network.pay({ to: deposit, coins: [60_000n, 40_000n], balance: 20_000n });
      const asStranger = { env: { SUI_KEY: stranger.getSecretKey() } };

      const runs = await Promise.all([sweep(), sweep([], asStranger)]);

      expect(runs.map(({ exitCode }) => exitCode)).toEqual([0, 0]);
      await expect(network.readBalance(deposit)).resolves.toBe(0n);
      await expect(network.readBalance(merchant)).resolves.toBe(119_400n);
    });

    it('is not disturbed by a coin of one unit, which the contract hands back', async () => {
      await network.pay({ to: deposit, coins: [60_000n, 40_000n, 1n] });

      const { exitCode, json } = await sweepWhileStrangerTakes(1n);

      expect(exitCode).toBe(0);
      expect(json.txHashes).toHaveLength(1);
      expect(json.assets).toMatchObject([{ amount: '100000' }]);
      await expect(network.readBalance(deposit)).resolves.toBe(1n);
    });
  });

  it('sends nothing when the wallet cannot pay for the gas', async () => {
    await network.pay({ to: deposit, balance: 10_000n });
    const { exitCode, json } = await sweep([], {
      env: { SUI_KEY: Ed25519Keypair.generate().getSecretKey() },
    });
    expect(exitCode).toBe(5);
    expect(json).toMatchObject({ assets: [], unconfirmed: [{ reason: 'dry-run-failed' }] });
    await expect(network.readBalance(deposit)).resolves.toBe(10_000n);
  });
});
