import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import type { AssetRef, UnsignedSweep } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeGrpcAnswer, encodeGrpcError } from '../../test/sui/fake-grpc.js';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import {
  PACKAGE_ID,
  SUI,
  USDC_TYPE,
  coinAsset,
  makeSuiPayment,
  type SuiPayment,
} from '../../test/sui/payment.js';
import { makeSweptEvent, type SweptFields } from '../../test/sui/swept-event.js';
import { createSuiGrpcReader, type SuiGrpcReader } from './grpc.js';
import { buildSweep, readSweepOutcome, simulateSweep, type SuiEventRecord } from './sweep.js';

const SUI_ON_CHAIN = `${'0'.repeat(63)}2::sui::SUI`;
const USDC_ON_CHAIN = USDC_TYPE.slice('0x'.length);
const OTHER = `0x${'77'.repeat(32)}`;
const USDC = coinAsset(USDC_TYPE);

let node: FakeSuiNode;
let reader: SuiGrpcReader;
let payment: SuiPayment;

beforeEach(async () => {
  node = await FakeSuiNode.start();
  reader = createSuiGrpcReader(node.url, { network: 'testnet' });
  payment = await makeSuiPayment(reader);
});
afterEach(() => {
  node.close();
});

function build(assets: readonly AssetRef[]): Promise<UnsignedSweep> {
  return buildSweep(payment.id, payment.anchor, assets, { sender: '0xbeef', reader });
}

const swept = (fields: SweptFields): SuiEventRecord => makeSweptEvent(payment, fields);

describe('readSweepOutcome on Sui', () => {
  it('adds up what the coins and the address balance of each asset paid out', async () => {
    const outcome = readSweepOutcome(await build([SUI, USDC]), [
      swept({ coinType: SUI_ON_CHAIN, merchant: 9_950n, fee: 51n }),
      swept({ coinType: USDC_ON_CHAIN, merchant: 597n, fee: 3n }),
      swept({ coinType: SUI_ON_CHAIN, merchant: 19_900n, fee: 101n }),
    ]);
    expect(outcome).toEqual({
      swept: [
        { asset: SUI, amount: 30_002n, merchant: 29_850n, fee: 152n },
        { asset: USDC, amount: 600n, merchant: 597n, fee: 3n },
      ],
      unconfirmed: [],
    });
  });

  it('says for which asset there is no record', async () => {
    const outcome = readSweepOutcome(await build([SUI, USDC]), [
      swept({ coinType: SUI_ON_CHAIN, merchant: 9_950n, fee: 51n }),
    ]);
    expect(outcome.unconfirmed).toEqual([{ asset: USDC, reason: 'no-record' }]);
  });

  it.each([
    ['another package', { packageId: OTHER }],
    ['another deposit', { deposit: OTHER }],
  ])('does not count the event of %s', async (_case, change) => {
    const event = swept({ coinType: SUI_ON_CHAIN, merchant: 9_950n, fee: 51n, ...change });
    expect(readSweepOutcome(await build([SUI]), [event]).swept).toEqual([]);
  });

  it('does not read an event of another type', async () => {
    const { bcs } = swept({ coinType: SUI_ON_CHAIN, merchant: 9_950n, fee: 51n });
    const event = { eventType: `${PACKAGE_ID}::deposit::Other`, bcs };
    expect(readSweepOutcome(await build([SUI]), [event]).swept).toEqual([]);
  });

  it('knows a coin type that the id writes with a short address', async () => {
    const short = coinAsset('0xA::usdc::USDC');
    const outcome = readSweepOutcome(await build([short]), [
      swept({ coinType: `${'0'.repeat(63)}a::usdc::USDC`, merchant: 199n, fee: 1n }),
    ]);
    expect(outcome.swept).toEqual([{ asset: short, amount: 200n, merchant: 199n, fee: 1n }]);
  });
});

describe('simulateSweep on Sui', () => {
  let unsigned: UnsignedSweep;

  beforeEach(async () => {
    unsigned = await build([SUI]);
  });

  const answerWith = (result: Partial<GrpcTypes.ExecutedTransaction>) => {
    const response = GrpcTypes.SimulateTransactionResponse.create({
      transaction: { transaction: { sender: '0xbeef' }, ...result },
    });
    const body = encodeGrpcAnswer(GrpcTypes.SimulateTransactionResponse.toBinary(response));
    node.intercept = () => ({ body });
  };

  it('has the outcome that the sweep would have', async () => {
    const { eventType, bcs } = swept({ coinType: SUI_ON_CHAIN, merchant: 9_950n, fee: 51n });
    answerWith({
      effects: GrpcTypes.TransactionEffects.create({ status: { success: true } }),
      events: GrpcTypes.TransactionEvents.create({
        events: [
          {
            packageId: PACKAGE_ID,
            module: 'deposit',
            sender: '0xbeef',
            eventType,
            contents: { value: bcs },
          },
        ],
      }),
    });
    await expect(simulateSweep(unsigned, reader)).resolves.toEqual({
      ok: true,
      outcome: {
        swept: [{ asset: SUI, amount: 10_001n, merchant: 9_950n, fee: 51n }],
        unconfirmed: [],
      },
    });
  });

  it('is not ok when the transaction fails', async () => {
    const error = { description: 'the package is paused' };
    answerWith({
      effects: GrpcTypes.TransactionEffects.create({ status: { success: false, error } }),
    });
    await expect(simulateSweep(unsigned, reader)).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining('the package is paused') as string,
    });
  });

  it('is not ok when the node refuses the transaction', async () => {
    const body = encodeGrpcError(GrpcStatusCode.INVALID_ARGUMENT, 'no gas');
    node.intercept = () => ({ body });
    await expect(simulateSweep(unsigned, reader)).resolves.toEqual({
      ok: false,
      error: `${node.url} answered: no gas`,
    });
  });

  it('knows nothing when the node does not answer', async () => {
    node.intercept = () => ({ status: 404 });
    await expect(simulateSweep(unsigned, reader)).rejects.toMatchObject({ code: 'TRANSPORT' });
  });
});
