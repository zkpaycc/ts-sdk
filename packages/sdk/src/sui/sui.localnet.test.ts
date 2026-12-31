import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils';
import {
  DESTINATION_REFUSAL_CODES,
  digest,
  type AssetRef,
  type SuiReader,
  type UnsignedSweep,
} from '@zkpay/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HAS_SUI, START_TIMEOUT_MS, SuiNetwork } from '../../test/sui/local-network.js';
import {
  SUI,
  coinAsset,
  makeSuiId,
  makeSuiPayment,
  type SuiIdOptions,
  type SuiPayment,
} from '../../test/sui/payment.js';
import { TestCoin } from '../../test/sui/test-coin.js';
import { readBalances } from './balances.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import { SUI_NATIVE_COIN_TYPE, parseSuiAddress, schemeConstants, suiAdapter } from './index.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';
import {
  buildCreateRegistryTx,
  buildSweep,
  readSweepOutcome,
  simulateSweep,
  type SuiUnsignedSweepPayload,
} from './sweep.js';

const TEST_TIMEOUT_MS = 60_000;
const { treasury } = schemeConstants();

describe.skipIf(!HAS_SUI)('Sui on a local network', { timeout: TEST_TIMEOUT_MS }, () => {
  let network: SuiNetwork;
  let reader: SuiGrpcReader;
  let sweeper: Ed25519Keypair;
  let merchant: string;

  beforeAll(async () => {
    network = await SuiNetwork.connectOrStart();
    reader = createSuiGrpcReader(network.url, { network: 'localnet' });
    sweeper = await network.createWallet();
  }, START_TIMEOUT_MS);
  afterAll(async () => {
    await network.stop();
  });
  beforeEach(() => {
    merchant = Ed25519Keypair.generate().toSuiAddress();
  });

  const idOptions = (options: SuiIdOptions = {}): SuiIdOptions => ({
    networkRef: network.networkRef,
    registry: network.registryId,
    destination: merchant,
    ...options,
  });

  describe('an anchor', () => {
    function publishPackage(transaction: Transaction): TransactionObjectArgument {
      const { modulesBase64, dependencies } = SUI_1_SCHEME;
      return transaction.publish({ modules: [...modulesBase64], dependencies: [...dependencies] });
    }

    function storeInBag(transaction: Transaction, cap: TransactionObjectArgument): void {
      const bag = transaction.moveCall({ target: '0x2::bag::new' });
      transaction.moveCall({
        target: '0x2::bag::add',
        typeArguments: ['bool', '0x2::package::UpgradeCap'],
        arguments: [bag, transaction.pure.bool(true), cap],
      });
      transaction.transferObjects([bag], network.bank.toSuiAddress());
    }

    it('is verified for the deployed contract', async () => {
      const check = await suiAdapter.checkAnchor(makeSuiId(idOptions()), { reader });
      expect(check).toMatchObject({
        status: 'verified',
        anchor: { constants: { packageId: network.packageId } },
      });
    });

    it('is refused when its Registry pays the fees to somebody else', async () => {
      const transaction = new Transaction();
      transaction.moveCall({
        target: `${network.packageId}::deposit::create_registry`,
        arguments: [transaction.pure.address(merchant)],
      });
      const registry = await network.createRegistry(transaction);
      await expect(
        suiAdapter.checkAnchor(makeSuiId(idOptions({ registry })), { reader }),
      ).resolves.toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });
    });

    it.each<[string, (transaction: Transaction) => void]>([
      [
        'transfers the UpgradeCap',
        (transaction) => {
          transaction.transferObjects([publishPackage(transaction)], network.bank.toSuiAddress());
        },
      ],
      [
        'stores the UpgradeCap in another object',
        (transaction) => {
          storeInBag(transaction, publishPackage(transaction));
        },
      ],
      [
        'publishes two packages and gives up only one UpgradeCap',
        (transaction) => {
          const cap = publishPackage(transaction);
          storeInBag(transaction, publishPackage(transaction));
          transaction.moveCall({ target: '0x2::package::make_immutable', arguments: [cap] });
        },
      ],
    ])('is refused when the publish transaction %s', async (_case, addCommands) => {
      const transaction = new Transaction();
      addCommands(transaction);
      const { packageIds } = await network.run(transaction);
      expect(packageIds).not.toHaveLength(0);
      for (const packageId of packageIds) {
        const registry = await network.createRegistry(
          buildCreateRegistryTx(network.bank.toSuiAddress(), packageId),
        );
        await expect(
          suiAdapter.checkAnchor(makeSuiId(idOptions({ registry })), { reader }),
        ).resolves.toEqual({ status: 'unsupported', reason: 'not-immutable' });
      }
    });
  });

  describe('a destination', () => {
    it('is accepted when nothing exists at its address', async () => {
      await expect(
        suiAdapter.checkDestination(parseSuiAddress(merchant), network.networkRef, reader),
      ).resolves.toEqual({ status: 'accepted' });
    });

    it('is refused when it is an object', async () => {
      const { registryId, networkRef } = network;
      await expect(
        suiAdapter.checkDestination(parseSuiAddress(registryId), networkRef, reader),
      ).resolves.toEqual({
        status: 'refused',
        code: DESTINATION_REFUSAL_CODES.sui.isObject,
      });
    });
  });

  describe('a sweep', () => {
    let payment: SuiPayment;
    let deposit: string;

    beforeEach(async () => {
      payment = await makeSuiPayment(reader, idOptions());
      deposit = payment.deposit.address;
    });

    const build = (assets: readonly AssetRef[], from: SuiReader = reader): Promise<UnsignedSweep> =>
      buildSweep(payment.id, payment.anchor, assets, {
        sender: sweeper.toSuiAddress(),
        reader: from,
      });

    let lastBalanceChanges: readonly {
      readonly coinType: string;
      readonly address: string;
      readonly amount: string;
    }[] = [];

    async function send(unsigned: UnsignedSweep) {
      const { transaction } = unsigned.payload as SuiUnsignedSweepPayload;
      const { events, balanceChanges } = await network.run(transaction, sweeper);
      lastBalanceChanges = balanceChanges;
      return readSweepOutcome(unsigned, events);
    }

    async function sweep(assets: readonly AssetRef[]) {
      const simulation = await simulateSweep(await build(assets), reader);
      const outcome = await send(await build(assets));
      expect(simulation).toEqual({ ok: true, outcome });
      return outcome;
    }

    it('forwards the coins and the address balance, each less its own fee', async () => {
      await network.pay({ to: deposit, coins: [6_000n, 4_001n], balance: 20_001n });

      await expect(sweep([SUI])).resolves.toEqual({
        swept: [{ asset: SUI, amount: 30_002n, merchant: 29_850n, fee: 152n }],
        unconfirmed: [],
      });

      const treasuryCredit = lastBalanceChanges
        .filter(
          ({ address, coinType }) =>
            normalizeSuiAddress(address) === normalizeSuiAddress(treasury) &&
            normalizeStructTag(coinType) === normalizeStructTag(SUI_NATIVE_COIN_TYPE),
        )
        .reduce((sum, { amount }) => sum + BigInt(amount), 0n);

      await expect(network.readBalance(merchant)).resolves.toBe(29_850n);
      expect(treasuryCredit).toBe(152n);
      await expect(network.readBalance(deposit)).resolves.toBe(0n);
    });

    it('takes 600 coins in two transactions, the largest first', async () => {
      const coins = Array.from({ length: 600 }, (_, index) => BigInt(index + 1) * 1_000n);
      await network.pay({ to: deposit, coins });
      const total = coins.reduce((sum, coin) => sum + coin);
      const smallest = coins.slice(0, 100).reduce((sum, coin) => sum + coin);

      const [first, second] = [await sweep([SUI]), await sweep([SUI])];

      expect(first.swept[0]?.amount).toBe(total - smallest);
      expect(second.swept[0]?.amount).toBe(smallest);
      await expect(network.readBalance(deposit)).resolves.toBe(0n);
    });

    it('does nothing for a balance of 1', async () => {
      await network.pay({ to: deposit, balance: 1n });
      const unsigned = await buildSweep(payment.id, payment.anchor, [SUI], {
        sender: sweeper.toSuiAddress(),
        reader,
        includeEmptyBalanceCall: true,
      });
      await expect(send(unsigned)).resolves.toEqual({
        swept: [],
        unconfirmed: [{ asset: SUI, reason: 'no-record' }],
      });
      await expect(network.readBalance(deposit)).resolves.toBe(1n);
    });

    it('leaves out a coin sent as a party object when reading and sweeping', async () => {
      await network.pay({ to: deposit, coins: [5_000n], partyCoins: [7_000n] });

      await expect(readBalances(payment.deposit, [SUI], reader)).resolves.toEqual([
        { asset: SUI, amount: 5_000n, form: 'coin-objects' },
        { asset: SUI, amount: 0n, form: 'address-balance' },
      ]);
      const listed = await reader.listCoins(deposit, '0x2::sui::SUI');
      expect(listed.map(({ balance }) => balance)).toEqual([5_000n]);

      await expect(sweep([SUI])).resolves.toEqual({
        swept: [{ asset: SUI, amount: 5_000n, merchant: 4_975n, fee: 25n }],
        unconfirmed: [],
      });
      await expect(network.readBalance(merchant)).resolves.toBe(4_975n);
      await expect(network.readBalance(deposit)).resolves.toBe(7_000n);
    });

    it('fails as a whole when somebody else took one of the coins first', async () => {
      await network.pay({ to: deposit, coins: [5_000n, 7_000n] });
      const late = await build([SUI]);
      await send(await build([SUI]));

      await expect(simulateSweep(late, reader)).resolves.toMatchObject({
        ok: false,
        conflict: true,
      });
      await expect(network.readBalance(merchant)).resolves.toBe(11_940n);
    });

    it('reports a conflict when a 1-unit coin changed version before simulation', async () => {
      await network.pay({ to: deposit, coins: [100_000n, 1n] });
      const stale = await build([SUI]);
      const listed = await reader.listCoins(deposit, '0x2::sui::SUI');
      const dust = listed.find(({ balance }) => balance === 1n);
      if (dust === undefined) throw new Error('expected 1-unit coin');
      // `buildSweep` skips sums <= 1n, so invoke `sweep_coins` directly to mimic a stranger churning the dust coin.
      const churnTx = new Transaction();
      const received = churnTx.makeMoveVec({
        type: '0x2::transfer::Receiving<0x2::coin::Coin<0x2::sui::SUI>>',
        elements: [
          churnTx.receivingRef({
            objectId: dust.coinObjectId,
            version: dust.version,
            digest: dust.digest,
          }),
        ],
      });
      churnTx.moveCall({
        target: `${network.packageId}::deposit::sweep_coins`,
        typeArguments: ['0x2::sui::SUI'],
        arguments: [
          churnTx.object(network.registryId),
          churnTx.object('0xcf'),
          received,
          churnTx.pure.address(merchant),
          churnTx.pure.vector('u8', [...digest(payment.id.payload)]),
        ],
      });
      await network.run(churnTx, sweeper);

      await expect(simulateSweep(stale, reader)).resolves.toMatchObject({
        ok: false,
        conflict: true,
      });
      await expect(network.readBalance(merchant)).resolves.toBe(0n);
    });

    it('cannot be simulated for a sender without SUI', async () => {
      await network.pay({ to: deposit, balance: 10_000n });
      const unsigned = await buildSweep(payment.id, payment.anchor, [SUI], {
        sender: merchant,
        reader,
      });
      await expect(simulateSweep(unsigned, reader)).resolves.toMatchObject({ ok: false });
    });

    describe('of a coin whose issuer can freeze it', () => {
      let coin: TestCoin;
      let asset: AssetRef;

      beforeAll(async () => {
        coin = await TestCoin.issueOn(network);
        asset = coinAsset(coin.type);
      });

      beforeEach(async () => {
        await network.pay({ to: deposit, coins: [10_000n], coin });
      });

      it('is forwarded together with SUI', async () => {
        await network.pay({ to: deposit, balance: 400n });
        await expect(sweep([SUI, asset])).resolves.toEqual({
          swept: [
            { asset: SUI, amount: 400n, merchant: 398n, fee: 2n },
            { asset, amount: 10_000n, merchant: 9_950n, fee: 50n },
          ],
          unconfirmed: [],
        });
        await expect(network.readBalance(merchant, coin.type)).resolves.toBe(9_950n);
      });

      it('takes no fee while the treasury is frozen', async () => {
        const frozenCoin = await TestCoin.issueOn(network);
        const frozenAsset = coinAsset(frozenCoin.type);
        await network.pay({ to: deposit, coins: [10_000n], coin: frozenCoin });
        await frozenCoin.freeze(treasury);
        await expect(sweep([frozenAsset])).resolves.toEqual({
          swept: [{ asset: frozenAsset, amount: 10_000n, merchant: 10_000n, fee: 0n }],
          unconfirmed: [],
        });
      });

      it('fails while the merchant is frozen', async () => {
        await coin.freeze(merchant);
        await expect(simulateSweep(await build([asset]), reader)).resolves.toMatchObject({
          ok: false,
        });
        await expect(network.readBalance(deposit, coin.type)).resolves.toBe(10_000n);
      });
    });
  });
});
