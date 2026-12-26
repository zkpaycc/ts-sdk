import { normalizeStructTag } from '@mysten/sui/utils';
import type { AssetRef, SuiCoinObject, SuiReader } from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OBJECT_DIGEST } from '../../test/sui/fake-chain.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import {
  MERCHANT,
  PACKAGE_ID,
  REGISTRY_ID,
  SUI,
  USDC_TYPE,
  coinAsset,
  makeSuiPayment,
  type SuiPayment,
} from '../../test/sui/payment.js';
import { formatSuiAddress, normalizeSuiAddress } from './address.js';
import { createSuiGraphqlReader } from './reader.js';
import { buildSweep, type SuiSweepOptions, type SuiUnsignedSweepPayload } from './sweep.js';

const SENDER = '0xbeef';
const USDC = coinAsset(USDC_TYPE);

function coinsWorth(...balances: readonly bigint[]): readonly SuiCoinObject[] {
  return balances.map((balance, index) => ({
    coinObjectId: formatSuiAddress(
      new Uint8Array(32).fill(0xc0).with(30, index >> 8).with(31, index & 0xff),
    ),
    version: '7',
    digest: OBJECT_DIGEST,
    balance,
  }));
}

describe('buildSweep on Sui', () => {
  let node: FakeSuiNode;
  let reader: SuiReader;
  let payment: SuiPayment;

  beforeEach(async () => {
    node = await FakeSuiNode.start();
    reader = createSuiGraphqlReader(node.graphqlUrl);
    payment = await makeSuiPayment(reader);
  });
  afterEach(() => {
    node.close();
  });

  const build = (assets: readonly AssetRef[], options: Partial<SuiSweepOptions> = { reader }) =>
    buildSweep(payment.id, payment.anchor, assets, { sender: SENDER, ...options });

  const commandsOf = (payload: unknown) =>
    (payload as SuiUnsignedSweepPayload).transaction
      .getData()
      .commands.map(({ $kind, MoveCall }) => MoveCall?.function ?? $kind);

  it('takes the coins and the address balance that the reader finds', async () => {
    node.chain.coins = coinsWorth(6_000n, 4_001n);
    node.chain.addressBalance = 20_001n;

    const { summary, payload } = await build([SUI]);

    expect(summary).toEqual({
      deposit: payment.deposit.address,
      destination: MERCHANT,
      assets: [{ asset: SUI, amount: 30_002n, merchant: 9_950n + 19_900n, fee: 51n + 101n }],
    });
    expect(commandsOf(payload)).toEqual(['MakeMoveVec', 'sweep_coins', 'sweep_balance']);
  });

  it('calls the package of the Registry with the terms of the payment', async () => {
    node.chain.addressBalance = 100n;
    const { payload } = await build([USDC]);
    const { transaction, packageId } = payload as SuiUnsignedSweepPayload;
    const { commands, inputs, sender } = transaction.getData();

    expect(packageId).toBe(PACKAGE_ID);
    expect(sender).toBe(normalizeSuiAddress(SENDER));
    expect(commands[0]?.MoveCall).toMatchObject({
      package: PACKAGE_ID,
      module: 'deposit',
      typeArguments: [normalizeStructTag(USDC_TYPE)],
    });
    expect(inputs.flatMap(({ UnresolvedObject }) => UnresolvedObject?.objectId ?? [])).toEqual([
      REGISTRY_ID,
      normalizeSuiAddress('0xcf'),
      normalizeSuiAddress('0xacc'),
    ]);
  });

  it('does not ask for what the caller knows', async () => {
    const { summary } = await build([SUI], {
      coinsByAsset: { [SUI.caip19]: coinsWorth(200n) },
      addressBalancesByAsset: { [SUI.caip19]: 400n },
    });
    expect(summary.assets).toEqual([{ asset: SUI, amount: 600n, merchant: 597n, fee: 3n }]);
  });

  it('takes the 500 largest of 600 coins and counts only those', async () => {
    const balances = Array.from({ length: 600 }, (_, index) => BigInt(index + 1) * 1_000n);
    const { summary, payload } = await build([SUI], {
      coinsByAsset: { [SUI.caip19]: coinsWorth(...balances) },
    });
    const taken = (payload as SuiUnsignedSweepPayload).transaction.getData().commands[0];

    expect(taken?.MakeMoveVec?.elements).toHaveLength(500);
    expect(summary.assets[0]?.amount).toBe(balances.slice(100).reduce((sum, each) => sum + each));
  });

  it.each([0n, 1n])('leaves out a part that holds %d', async (dust) => {
    node.chain.coins = coinsWorth(dust);
    node.chain.addressBalance = dust;
    expect(commandsOf((await build([SUI])).payload)).toEqual([]);
  });

  it('sweeps an address balance that looks empty when it is told to', async () => {
    const { payload } = await build([SUI], { reader, includeEmptyBalanceCall: true });
    expect(commandsOf(payload)).toEqual(['sweep_balance']);
  });

  it('does not build a sweep on a balance that could not be read', async () => {
    node.intercept = () => ({ status: 503 });
    await expect(build([SUI])).rejects.toMatchObject({ code: 'TRANSPORT' });
  });

  it('refuses the same asset twice', async () => {
    await expect(build([SUI, USDC, SUI])).rejects.toThrow(`Duplicate asset ${SUI.caip19}`);
  });

  it('refuses a sender that is no address', async () => {
    await expect(build([SUI], { reader, sender: 'nobody' })).rejects.toMatchObject({
      code: 'ADDRESS_SHAPE',
    });
  });

  it('refuses an anchor that does not name its package', async () => {
    const anchor = issueVerifiedAnchor({ ...payment.anchor, constants: {} });
    await expect(
      buildSweep(payment.id, anchor, [SUI], { sender: SENDER, reader }),
    ).rejects.toMatchObject({ code: 'UNSUPPORTED_ANCHOR' });
  });
});
