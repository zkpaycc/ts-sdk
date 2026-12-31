import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64 } from '@mysten/sui/utils';
import { decodeId, digest, encodeId } from '@zkpay/core';
import { createSuiGrpcReader, type SuiGrpcReader } from '@zkpay/sdk/sui/grpc';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  HAS_SUI,
  START_TIMEOUT_MS,
  SuiNetwork,
} from '../../../../sdk/test/sui/local-network.js';
import { makeSuiPayment, SUI } from '../../../../sdk/test/sui/payment.js';
import { TestCoin } from '../../../../sdk/test/sui/test-coin.js';
import { FAST_CLOCK, runCli, type Person } from '../../../test/io.js';
import { planSweep } from '../../sweep/plan.js';
import { sendSweeps } from '../../sweep/send.js';
import { createSweeper } from './sweeper.js';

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
    network = await SuiNetwork.start();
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

    beforeEach(async () => {
      coin = await TestCoin.issueOn(network);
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

  it('recovers deterministically when a stranger bumps the 1-unit coin version before signing and simulation', async () => {
    const payment = await makeSuiPayment(reader, {
      networkRef: network.networkRef,
      registry: network.registryId,
      destination: merchant,
    });
    const payDeposit = payment.deposit.address;
    await network.pay({ to: payDeposit, coins: [100_000n, 1n] });

    const stranger = await network.createWallet();
    const paymentDigest = [...digest(payment.id.payload)];
    const churnDust = async () => {
      const listed = await reader.listCoins(payDeposit, '0x2::sui::SUI');
      const dust = listed.find(({ balance }) => balance === 1n);
      if (dust === undefined) throw new Error('expected 1-unit coin');
      const tx = new Transaction();
      const received = tx.makeMoveVec({
        type: '0x2::transfer::Receiving<0x2::coin::Coin<0x2::sui::SUI>>',
        elements: [
          tx.receivingRef({
            objectId: dust.coinObjectId,
            version: dust.version,
            digest: dust.digest,
          }),
        ],
      });
      tx.moveCall({
        target: `${network.packageId}::deposit::sweep_coins`,
        typeArguments: ['0x2::sui::SUI'],
        arguments: [
          tx.object(network.registryId),
          tx.object('0xcf'),
          received,
          tx.pure.address(merchant),
          tx.pure.vector('u8', paymentDigest),
        ],
      });
      await network.run(tx, stranger);
    };

    const sweeper = createSweeper(payment, reader);
    const holdings = [
      {
        asset: SUI,
        balances: [
          { asset: SUI, amount: 100_001n, form: 'coin-objects' },
          { asset: SUI, amount: 0n, form: 'address-balance' },
        ],
      },
    ];
    const [stale] = await sweeper.plan(holdings, wallet.toSuiAddress());
    if (stale === undefined) throw new Error('expected initial sweep');

    // Churn once before `planSweep` (simulate conflict) and once before `sendSweeps` (signSweep conflict).
    await churnDust();
    let retries = 0;
    const retryAfterConflict = async (sweep: typeof stale, sender: string) => {
      retries += 1;
      return sweeper.retryAfterConflict?.(sweep, sender) ?? null;
    };
    const plan = await planSweep(
      { ...sweeper, plan: () => Promise.resolve([stale]), retryAfterConflict },
      holdings,
      wallet.toSuiAddress(),
    );
    expect(plan.leftOut).toEqual([]);
    expect(plan.steps).toHaveLength(1);
    expect(retries).toBe(1);

    const [freshWithDust] = await sweeper.plan(holdings, wallet.toSuiAddress());
    if (freshWithDust === undefined) throw new Error('expected second stale sweep');
    await churnDust();
    const signer = await sweeper.parseKey(wallet.getSecretKey());
    const sent = await sendSweeps(
      [{ sweep: freshWithDust, expected: { swept: freshWithDust.summary.assets, open: [] } }],
      signer,
      { stderr: () => undefined, clock: FAST_CLOCK },
      retryAfterConflict,
    );
    expect(sent.problem).toBeUndefined();
    expect(retries).toBe(2);
    expect(sent.result.swept).toMatchObject([{ amount: 100_000n, merchant: 99_500n, fee: 500n }]);
    await expect(network.readBalance(merchant)).resolves.toBe(99_500n);
    await expect(network.readBalance(payDeposit)).resolves.toBe(1n);
  });

  it('still sweeps the largest coin while a stranger keeps sweeping a 1-unit coin', async () => {
    await network.pay({ to: deposit, coins: [100_000n, 1n] });
    const stranger = await network.createWallet();
    const paymentDigest = [...digest(decodeId(id).payload)];
    const stop = new AbortController();
    const churn = (async () => {
      for (let i = 0; i < 50 && !stop.signal.aborted; i += 1) {
        const listed = await reader.listCoins(deposit, '0x2::sui::SUI');
        const dust = listed.find(({ balance }) => balance === 1n);
        if (dust === undefined) break;
        const tx = new Transaction();
        const received = tx.makeMoveVec({
          type: '0x2::transfer::Receiving<0x2::coin::Coin<0x2::sui::SUI>>',
          elements: [
            tx.receivingRef({
              objectId: dust.coinObjectId,
              version: dust.version,
              digest: dust.digest,
            }),
          ],
        });
        tx.moveCall({
          target: `${network.packageId}::deposit::sweep_coins`,
          typeArguments: ['0x2::sui::SUI'],
          arguments: [
            tx.object(network.registryId),
            tx.object('0xcf'),
            received,
            tx.pure.address(merchant),
            tx.pure.vector('u8', paymentDigest),
          ],
        });
        await network.run(tx, stranger).catch(() => undefined);
      }
    })();

    try {
      const { exitCode, json } = await sweep();
      expect(exitCode).toBe(0);
      expect(json.txHashes.length).toBeGreaterThanOrEqual(1);
      await expect(network.readBalance(merchant)).resolves.toBe(99_500n);
    } finally {
      stop.abort();
      await churn;
    }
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
