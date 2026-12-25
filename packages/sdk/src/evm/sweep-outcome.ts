import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { isAddressEqual, parseEventLogs, type Address, type Log, type RpcLog } from 'viem';
import { toSweepOutcome } from '../sweep-outcome.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI, toTokenAddress } from './abi.js';

/**
 * Reads from the logs of a mined sweep what it forwarded. A mined transaction alone proves nothing:
 * when the destination refuses the money, the contract keeps it in the deposit and still succeeds.
 * Counts only what the deposit itself wrote, because a destination can write the same events.
 */
export function readSweepOutcome(
  unsigned: UnsignedSweep,
  logs: readonly (Log | RpcLog)[],
): SweepOutcome {
  const deposit = unsigned.summary.deposit as Address;
  const records = parseEventLogs({
    abi: ZKPAY_DEPOSIT_FACTORY_ABI,
    eventName: ['Swept', 'PayoutDeferred'],
    logs: [...logs],
  }).filter(({ address }) => isAddressEqual(address, deposit));

  return toSweepOutcome(unsigned, (asset) => {
    const token = toTokenAddress(asset);
    const record = records.find(({ args }) => isAddressEqual(args.asset, token));
    if (record === undefined) return 'no-record';
    if (record.eventName === 'PayoutDeferred') return 'payout-deferred';
    return { merchant: record.args.amount, fee: record.args.fee };
  });
}
