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
import { COMPILED } from '../../test/sui/publish.js';
import { TestCoin } from '../../test/sui/test-coin.js';
import { readBalances } from './balances.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import { parseSuiAddress, suiAdapter } from './index.js';
import {
  buildImmutablePublishTx,
  buildSweep,
  isSuiSweepConflict,
  readSweepOutcome,
  simulateSweep,
  type SuiUnsignedSweepPayload,
} from './sweep.js';

const TEST_TIMEOUT_MS = 60_000;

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

    it('creates Registry #1 under Root and sweeps coins and balance on both shards', async () => {
      const rootId = (await suiAdapter.checkAnchor(makeSuiId(idOptions()), { reader })) as {
        status: 'verified';
        anchor: { constants: Record<string, unknown> };
      };
      const expectedRootId = String(rootId.anchor.constants['rootId']);
      const createTx = new Transaction();
      createTx.moveCall({
        target: `${network.packageId}::deposit::create_registry`,
        arguments: [createTx.object(expectedRootId), createTx.object(network.feeCollectorCapId)],
      });
      const { findChanged } = await network.run(createTx, network.bank);
      const registry1 = findChanged(/::deposit::Registry$/);
      const payment1 = await makeSuiPayment(reader, idOptions({ registry: registry1 }));
      expect(payment1.anchor.constants).toMatchObject({
        packageId: network.packageId,
        rootId: expectedRootId,
        registryId: registry1,
        registryIndex: 1,
      });
      await network.pay({ to: payment1.deposit.address, coins: [10_000n], balance: 20_000n });
      const unsigned = await buildSweep(payment1.id, payment1.anchor, [SUI], {
        sender: sweeper.toSuiAddress(),
        reader,
      });
      const { transaction } = unsigned.payload as SuiUnsignedSweepPayload;
      const { events } = await network.run(transaction, sweeper);
      expect(readSweepOutcome(unsigned, events)).toEqual({
        swept: [{ asset: SUI, amount: 30_000n, merchant: 29_850n, fee: 150n }],
        unconfirmed: [],
      });
    });

    it('is verified for a copy of the contract that somebody else published', async () => {
      const publish = buildImmutablePublishTx(sweeper.toSuiAddress());
      const { findChanged } = await network.run(publish, sweeper);
      const registry = findChanged(/::deposit::Registry$/);
      await expect(
        suiAdapter.checkAnchor(makeSuiId(idOptions({ registry })), { reader }),
      ).resolves.toMatchObject({
        status: 'verified',
        anchor: { constants: { packageId: findChanged(/^package$/), registryId: registry } },
      });
    });

    it.each<[string, (transaction: Transaction) => void]>([
      [
        'transfers the UpgradeCap',
        (transaction) => {
          transaction.transferObjects([transaction.publish(COMPILED)], network.bank.toSuiAddress());
        },
      ],
      [
        'stores the UpgradeCap in another object',
        (transaction) => {
          storeInBag(transaction, transaction.publish(COMPILED));
        },
      ],
      [
        'publishes two packages and gives up only one UpgradeCap',
        (transaction) => {
          const cap = transaction.publish(COMPILED);
          storeInBag(transaction, transaction.publish(COMPILED));
          transaction.moveCall({ target: '0x2::package::make_immutable', arguments: [cap] });
        },
      ],
    ])('is refused when the publish transaction %s', async (_case, addCommands) => {
      const transaction = new Transaction();
      addCommands(transaction);
      const registries = (await network.run(transaction)).listChanged(/::deposit::Registry$/);
      expect(registries).not.toHaveLength(0);
      for (const registry of registries) {
        await expect(
          suiAdapter.checkAnchor(makeSuiId(idOptions({ registry })), { reader }),
        ).resolves.toEqual({ status: 'unsupported', reason: 'code-mismatch' });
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

      await expect(network.readBalance(merchant)).resolves.toBe(29_850n);
      await expect(network.readBalance(deposit)).resolves.toBe(0n);
    });

    it('leaves the fees of all sweeps to whoever has the cap that collects them', async () => {
      const collector = Ed25519Keypair.generate().toSuiAddress();
      const coin = await TestCoin.issueOn(network);
      const asset = coinAsset(coin.type);
      await network.pay({ to: deposit, coins: [10_000n], balance: 20_000n, coin });
      await sweep([asset]);
      await network.pay({ to: deposit, balance: 40_000n, coin });
      await sweep([asset]);

      await expect(network.collectFees(sweeper, coin.type)).rejects.toThrow('is owned by');
      await network.collectFees(network.bank, coin.type, collector);
      await expect(network.readBalance(collector, coin.type)).resolves.toBe(350n);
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

    it('fails as a whole when somebody else touched one of the coins first', async () => {
      await network.pay({ to: deposit, coins: [1n, 1n] });
      const late = await build([SUI]);
      const [coin] = await reader.listCoins(deposit, '0x2::sui::SUI');
      const touch = new Transaction();
      network.sweepCallsFor(touch, payment.id).sweepCoins('0x2::sui::SUI', coin ? [coin] : []);
      await network.run(touch, network.bank);

      await expect(simulateSweep(late, reader)).resolves.toMatchObject({
        ok: false,
        error: expect.stringContaining("provided version doesn't match") as string,
        conflict: true,
      });
      await expect(network.readBalance(deposit)).resolves.toBe(2n);
    });

    it('fails with a conflict when another one empties the address balance at the same moment', async () => {
      const signers = [sweeper, network.bank];
      const losses: (boolean | undefined)[] = [];
      for (let round = 0; round < 4; round += 1) {
        await network.pay({ to: deposit, balance: 10_000n });
        const signed = await Promise.all(
          signers.map(async (signer) => {
            const transaction = new Transaction();
            transaction.setSender(signer.toSuiAddress());
            network.sweepCallsFor(transaction, payment.id).sweepBalance('0x2::sui::SUI');
            const bytes = await transaction.build({ client: network.client });
            return { transaction: bytes, signatures: [(await signer.signTransaction(bytes)).signature] };
          }),
        );
        const results = await Promise.all(signed.map((each) => network.client.executeTransaction(each)));
        for (const { Transaction: landed, FailedTransaction: failed } of results) {
          await network.waitFor((landed ?? failed).digest);
          if (failed !== undefined) losses.push(isSuiSweepConflict(failed.status.error));
        }
      }

      expect(losses).not.toHaveLength(0);
      expect(losses).not.toContain(false);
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
