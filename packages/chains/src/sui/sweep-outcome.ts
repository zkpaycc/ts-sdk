import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { toSweepOutcome } from '../sweep-outcome.js';
import { normalizeSuiAddress } from './address.js';
import { decodeSuiAssetCoinType, normalizeSuiCoinType } from './coin-type.js';
import { parseSuiSweptEvent } from './events.js';
import { schemeConstants } from './scheme.js';
import type { SuiUnsignedSweepPayload } from './transaction.js';

export interface SuiEventRecord {
  readonly eventType: string;
  readonly bcs: Uint8Array;
}

export function readSweepOutcome(
  unsigned: UnsignedSweep,
  events: readonly SuiEventRecord[],
): SweepOutcome {
  const { packageId } = unsigned.payload as SuiUnsignedSweepPayload;
  const sweptType = `${normalizeSuiAddress(packageId)}::${schemeConstants().registryModule}::Swept`;
  const targetDeposit = normalizeSuiAddress(unsigned.summary.deposit);
  const records = events
    .filter(({ eventType }) => normalizeSuiCoinType(eventType) === sweptType)
    .map((event) => parseSuiSweptEvent(event.bcs))
    .filter(({ deposit }) => normalizeSuiAddress(deposit) === targetDeposit);

  return toSweepOutcome(unsigned, ({ raw }) => {
    const coinType = normalizeSuiCoinType(decodeSuiAssetCoinType(raw));
    const parts = records.filter((record) => normalizeSuiCoinType(record.coinType) === coinType);
    if (parts.length === 0) return 'no-record';
    return {
      merchant: parts.reduce((sum, { merchantAmount }) => sum + merchantAmount, 0n),
      fee: parts.reduce((sum, { feeAmount }) => sum + feeAmount, 0n),
    };
  });
}
