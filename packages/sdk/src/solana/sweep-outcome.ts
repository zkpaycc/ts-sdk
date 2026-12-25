import type { SweepOutcome, UnsignedSweep } from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import { toSweepOutcome } from '../sweep-outcome.js';
import { decodeSolanaAssetTerm } from './asset-term.js';
import { parseSolanaLogLines } from './logs.js';
import { SYSTEM_PROGRAM_ID } from './programs.js';
import type { SolanaUnsignedSweepPayload } from './transaction.js';

/** The runtime writes this in place of every line past its limit. */
const LOG_TRUNCATED = 'Log truncated';

/**
 * Reads from the log lines of a landed sweep what it forwarded. A landed transaction alone proves
 * nothing: when the destination cannot take the money, the program keeps it in the deposit and
 * still succeeds. Counts only what the zkpay program wrote about this payment.
 */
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
