import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import { toSweepOutcome } from '../sweep-outcome.js';
import { decodeSolanaAssetTerm } from './asset-term.js';
import { parseSolanaLogLines } from './logs.js';
import { SYSTEM_PROGRAM_ID } from './programs.js';
import type { SolanaUnsignedSweepPayload } from './transaction.js';

const LOG_TRUNCATED = 'Log truncated';

/** A transaction can land although the program kept the money in the deposit. */
export function readSweepOutcome(
  unsigned: UnsignedSweep,
  logs: readonly string[],
): SweepOutcome {
  const { programAddress, digest } = unsigned.payload as SolanaUnsignedSweepPayload;
  const { destination } = unsigned.summary;
  const digestHex = toPrefixedHex(digest);
  const records = parseSolanaLogLines(logs, programAddress).filter(
    (record) => record.digestHex === digestHex && record.destination === destination,
  );

  return toSweepOutcome(unsigned, ({ raw }) => {
    const mint = raw === null ? SYSTEM_PROGRAM_ID : decodeSolanaAssetTerm(raw).mint;
    const record = records.find((candidate) => candidate.mint === mint);
    if (record === undefined) return logs.includes(LOG_TRUNCATED) ? 'records-truncated' : 'no-record';
    if (record.kind === 'deferred') return record.reason;
    return { merchant: record.merchantAmount, fee: record.fee };
  });
}
