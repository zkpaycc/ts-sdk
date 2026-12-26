import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import {
  DESTINATION_REFUSAL_CODES,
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
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import { parseSuiAddress, schemeConstants, suiAdapter } from './index.js';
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
    network = await SuiNetwork.start();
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

    async function send(unsigned: UnsignedSweep) {
      const { transaction } = unsigned.payload as SuiUnsignedSweepPayload;
      const { events } = await network.run(transaction, sweeper);
      return readSweepOutcome(unsigned, events);
    }

    /** A dry run has to promise exactly what the transaction then does. */
    async function sweep(assets: readonly AssetRef[]) {
      const simulation = await simulateSweep(await build(assets), reader);
      const outcome = await send(await build(assets));
      expect(simulation).toEqual({ ok: true, outcome });
      return outcome;
    }

    it('forwards the coins and the address balance, each less its own fee', async () => {
      await network.pay({ to: deposit, coins: [6_000n, 4_001n], balance: 20_001n });
      const before = await network.readBalance(treasury);

      await expect(sweep([SUI])).resolves.toEqual({
        swept: [{ asset: SUI, amount: 30_002n, merchant: 29_850n, fee: 152n }],
        unconfirmed: [],
      });

      await expect(network.readBalance(merchant)).resolves.toBe(29_850n);
      await expect(network.readBalance(treasury)).resolves.toBe(before + 152n);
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

    it('fails as a whole when somebody else took one of the coins first', async () => {
      await network.pay({ to: deposit, coins: [5_000n, 7_000n] });
      const late = await build([SUI]);
      await send(await build([SUI]));

      await expect(simulateSweep(late, reader)).resolves.toMatchObject({ ok: false });
      await expect(network.readBalance(merchant)).resolves.toBe(11_940n);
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

      beforeEach(async () => {
        coin = await TestCoin.issueOn(network);
        asset = coinAsset(coin.type);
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
        await coin.freeze(treasury);
        await expect(sweep([asset])).resolves.toEqual({
          swept: [{ asset, amount: 10_000n, merchant: 10_000n, fee: 0n }],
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
