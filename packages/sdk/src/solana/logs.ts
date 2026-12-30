import { base64 } from '@scure/base';
import { bytesToUtf8Strict, isAllZero, toPrefixedHex } from '@zkpay/core/bytes';
import { formatSolanaAddress } from './address.js';
import { readUint64 } from '../little-endian.js';

export type SolanaFeeTo = 'treasury' | 'destination';
export type SolanaDeferReason =
  | 'destination-below-rent'
  | 'deposit-token-account-frozen'
  | 'destination-frozen';

interface SolanaRecord {
  readonly version: number;
  /** The all-zero address for SOL. */
  readonly mint: string;
  readonly isNative: boolean;
  readonly digestHex: string;
  readonly destination: string;
}

export interface DecodedSweptLog extends SolanaRecord {
  readonly kind: 'swept';
  readonly merchantAmount: bigint;
  readonly fee: bigint;
  readonly feeTo: SolanaFeeTo;
}

export interface DecodedPayoutDeferredLog extends SolanaRecord {
  readonly kind: 'deferred';
  readonly amountHeld: bigint;
  readonly reason: SolanaDeferReason;
}

export type DecodedSolanaLog = DecodedSweptLog | DecodedPayoutDeferredLog;

const RECORD_PREFIX = 'Program data: ';
const CALL_LINE = /^Program ([1-9A-HJ-NP-Za-km-z]{32,44}) (invoke|success|failed)\b/;

const COMMON_LENGTHS = [1, 32, 32, 32];
const SWEPT_LENGTHS = [...COMMON_LENGTHS, 8, 8, 1];
const DEFERRED_LENGTHS = [...COMMON_LENGTHS, 8, 1];
const FEE_RECEIVERS: readonly (SolanaFeeTo | undefined)[] = ['treasury', 'destination'];
const DEFER_REASONS: readonly (SolanaDeferReason | undefined)[] = [
  undefined,
  'destination-below-rent',
  'deposit-token-account-frozen',
  'destination-frozen',
];

function decodeFields(line: string): readonly Uint8Array[] {
  try {
    return line.slice(RECORD_PREFIX.length).trim().split(/\s+/).map((field) => base64.decode(field));
  } catch {
    return [];
  }
}

function hasLengths(fields: readonly Uint8Array[], lengths: readonly number[]): boolean {
  return (
    fields.length === lengths.length &&
    fields.every((field, index) => field.length === lengths[index])
  );
}

function decodeCommon([version, mint, digest, destination]: readonly Uint8Array[]): SolanaRecord {
  const mintBytes = mint ?? new Uint8Array();
  return {
    version: version?.[0] ?? 0,
    mint: formatSolanaAddress(mintBytes),
    isNative: isAllZero(mintBytes),
    digestHex: toPrefixedHex(digest ?? new Uint8Array()),
    destination: formatSolanaAddress(destination ?? new Uint8Array()),
  };
}

function decodeSwept(fields: readonly Uint8Array[]): DecodedSweptLog | null {
  const [merchantAmount, fee, receiver] = fields.slice(COMMON_LENGTHS.length);
  const feeTo = FEE_RECEIVERS[receiver?.[0] ?? -1];
  if (merchantAmount === undefined || fee === undefined || feeTo === undefined) return null;
  return {
    kind: 'swept',
    ...decodeCommon(fields),
    merchantAmount: readUint64(merchantAmount),
    fee: readUint64(fee),
    feeTo,
  };
}

function decodeDeferred(fields: readonly Uint8Array[]): DecodedPayoutDeferredLog | null {
  const [amountHeld, code] = fields.slice(COMMON_LENGTHS.length);
  const reason = DEFER_REASONS[code?.[0] ?? -1];
  if (amountHeld === undefined || reason === undefined) return null;
  return {
    kind: 'deferred',
    ...decodeCommon(fields),
    amountHeld: readUint64(amountHeld),
    reason,
  };
}

export function parseSolanaLogLine(line: string): DecodedSolanaLog | null {
  if (!line.startsWith(RECORD_PREFIX)) return null;
  const [tag, ...fields] = decodeFields(line);
  const name = tag && bytesToUtf8Strict(tag);
  if (name === 'zkpay.swept' && hasLengths(fields, SWEPT_LENGTHS)) return decodeSwept(fields);
  if (name === 'zkpay.deferred' && hasLengths(fields, DEFERRED_LENGTHS)) {
    return decodeDeferred(fields);
  }
  return null;
}

function parseRecords(lines: readonly string[]): DecodedSolanaLog[] {
  return lines.map(parseSolanaLogLine).filter((record) => record !== null);
}

/**
 * The records of each call of the program, in the order of the calls. Leaves out what other
 * programs wrote. Nodes cut off a long log, so the last calls can be missing.
 */
export function parseSolanaLogsByCall(
  logs: readonly string[],
  programId: string,
): DecodedSolanaLog[][] {
  const running: string[][] = [];
  const ownCalls: string[][] = [];
  for (const line of logs) {
    const [, program, event] = CALL_LINE.exec(line) ?? [];
    if (event === undefined) {
      running.at(-1)?.push(line);
    } else if (event === 'invoke') {
      const lines: string[] = [];
      running.push(lines);
      if (program === programId) ownCalls.push(lines);
    } else {
      running.pop();
    }
  }
  return ownCalls.map(parseRecords);
}

/** Without `programId`, it also counts records that any other program may have forged. */
export function parseSolanaLogLines(
  logs: readonly string[],
  programId?: string,
): DecodedSolanaLog[] {
  return programId === undefined
    ? parseRecords(logs)
    : parseSolanaLogsByCall(logs, programId).flat();
}
