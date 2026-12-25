import { encodeAbiParameters, encodeEventTopics, zeroAddress, type Address, type RpcLog } from 'viem';
import { describe, expect, it } from 'vitest';
import { MERCHANT, makeEvmPayment, nativeAsset, tokenAsset } from '../../test/evm/payment.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI } from './abi.js';
import { buildSweep, readSweepOutcome } from './sweep.js';

const COIN = nativeAsset();
const TOKEN = tokenAsset('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
const TOKEN_ADDRESS: Address = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

const { id, anchor, deposit } = await makeEvmPayment();
const unsigned = await buildSweep(id, anchor, [COIN, TOKEN], {
  sender: MERCHANT,
  balances: { [COIN.caip19]: 1_000n, [TOKEN.caip19]: 2_000n },
});

function toLog(address: string, topics: readonly unknown[], data: `0x${string}`): RpcLog {
  return {
    address,
    topics,
    data,
    blockHash: null,
    blockNumber: null,
    logIndex: null,
    transactionHash: null,
    transactionIndex: null,
    removed: false,
  } as unknown as RpcLog;
}

function sweptLog(asset: Address, amount: bigint, fee: bigint, from = deposit.address): RpcLog {
  const topics = encodeEventTopics({
    abi: ZKPAY_DEPOSIT_FACTORY_ABI,
    eventName: 'Swept',
    args: { asset, destination: MERCHANT },
  });
  const types = [{ type: 'uint256' }, { type: 'uint256' }, { type: 'bool' }] as const;
  return toLog(from, topics, encodeAbiParameters(types, [amount, fee, fee > 0n]));
}

function deferredLog(asset: Address, amount: bigint): RpcLog {
  const topics = encodeEventTopics({
    abi: ZKPAY_DEPOSIT_FACTORY_ABI,
    eventName: 'PayoutDeferred',
    args: { asset },
  });
  return toLog(deposit.address, topics, encodeAbiParameters([{ type: 'uint256' }], [amount]));
}

describe('readSweepOutcome', () => {
  it('takes the amounts from the records and not from the balances before', () => {
    const logs = [sweptLog(zeroAddress, 900n, 5n), sweptLog(TOKEN_ADDRESS, 1_990n, 10n)];
    expect(readSweepOutcome(unsigned, logs)).toEqual({
      swept: [
        { asset: COIN, amount: 905n, merchant: 900n, fee: 5n },
        { asset: TOKEN, amount: 2_000n, merchant: 1_990n, fee: 10n },
      ],
      unconfirmed: [],
    });
  });

  it('does not count a payout that the destination refused', () => {
    const logs = [deferredLog(zeroAddress, 1_000n), sweptLog(TOKEN_ADDRESS, 1_990n, 10n)];
    expect(readSweepOutcome(unsigned, logs)).toMatchObject({
      swept: [{ asset: TOKEN }],
      unconfirmed: [{ asset: COIN, reason: 'payout-deferred' }],
    });
  });

  it('does not count an asset without a record', () => {
    expect(readSweepOutcome(unsigned, [])).toEqual({
      swept: [],
      unconfirmed: [
        { asset: COIN, reason: 'no-record' },
        { asset: TOKEN, reason: 'no-record' },
      ],
    });
  });

  it('ignores the same record from another contract', () => {
    const logs = [sweptLog(zeroAddress, 995n, 5n, MERCHANT)];
    expect(readSweepOutcome(unsigned, logs).swept).toEqual([]);
  });
});
