import { bcs } from '@mysten/sui/bcs';
import { normalizeStructTag } from '@mysten/sui/utils';
import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { toSweepOutcome } from '../sweep-outcome.js';
import { decodeSuiAssetCoinType } from './coin-type.js';
import { schemeConstants } from './scheme.js';
import type { SuiUnsignedSweepPayload } from './transaction.js';

const Swept = bcs.struct('Swept', {
  registry: bcs.Address,
  deposit: bcs.Address,
  destination: bcs.Address,
  digest: bcs.byteVector(),
  coinType: bcs.string(),
  merchantAmount: bcs.u64(),
  feeAmount: bcs.u64(),
});

/** An event as the client of `@mysten/sui` returns it with `include: { events: true }`. */
export interface SuiEventRecord {
  readonly eventType: string;
  readonly bcs: Uint8Array;
}

/**
 * Reads from the events of an executed sweep what it forwarded. The contract writes one event for the
 * coin objects and one for the address balance, and none for a part that held nothing.
 */
export function readSweepOutcome(
  unsigned: UnsignedSweep,
  events: readonly SuiEventRecord[],
): SweepOutcome {
  const { packageId } = unsigned.payload as SuiUnsignedSweepPayload;
  const sweptType = `${packageId}::${schemeConstants().registryModule}::Swept`;
  const records = events
    .filter(({ eventType }) => eventType === sweptType)
    .map((event) => Swept.parse(event.bcs))
    .filter(({ deposit }) => deposit === unsigned.summary.deposit);

  return toSweepOutcome(unsigned, ({ raw }) => {
    const coinType = normalizeStructTag(decodeSuiAssetCoinType(raw));
    const parts = records.filter((record) => normalizeStructTag(record.coinType) === coinType);
    if (parts.length === 0) return 'no-record';
    return {
      merchant: parts.reduce((sum, { merchantAmount }) => sum + BigInt(merchantAmount), 0n),
      fee: parts.reduce((sum, { feeAmount }) => sum + BigInt(feeAmount), 0n),
    };
  });
}
