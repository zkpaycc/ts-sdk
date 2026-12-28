import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { isAddressEqual, parseEventLogs, type Address, type Log, type RpcLog } from 'viem';
import { toSweepOutcome } from '../sweep-outcome.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI, toTokenAddress } from './abi.js';
import type { EvmUnsignedSweepPayload } from './sweep.js';

export function readSweepOutcome(
  unsigned: UnsignedSweep,
  logs: readonly (Log | RpcLog)[],
): SweepOutcome {
  const factory = (unsigned.payload as EvmUnsignedSweepPayload).to;
  const deposit = unsigned.summary.deposit as Address;
  const records = parseEventLogs({
    abi: ZKPAY_DEPOSIT_FACTORY_ABI,
    eventName: ['Swept', 'PayoutDeferred'],
    logs: [...logs],
  }).filter(
    ({ address, args }) =>
      isAddressEqual(address, factory) && isAddressEqual(args.deposit, deposit),
  );

  return toSweepOutcome(unsigned, (asset) => {
    const token = toTokenAddress(asset);
    const record = records.find(({ args }) => isAddressEqual(args.asset, token));
    if (record === undefined) return 'no-record';
    if (record.eventName === 'PayoutDeferred') return 'payout-deferred';
    return { merchant: record.args.amount, fee: record.args.fee };
  });
}
