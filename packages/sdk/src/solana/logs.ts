import { bytesToHex, formatSolanaAddress } from './pda.js';

export type SolanaFeeTo = 'treasury' | 'destination';
export type SolanaDeferReason =
  | 'destination-below-rent'
  | 'deposit-token-account-frozen'
  | 'destination-frozen';

export interface DecodedSweptLog {
  readonly kind: 'swept';
  readonly version: number;
  readonly mint: string;
  readonly isNative: boolean;
  readonly digestHex: string;
  readonly destination: string;
  readonly merchantAmount: bigint;
  readonly fee: bigint;
  readonly feeTo: SolanaFeeTo;
}

export interface DecodedPayoutDeferredLog {
  readonly kind: 'deferred';
  readonly version: number;
  readonly mint: string;
  readonly isNative: boolean;
  readonly digestHex: string;
  readonly destination: string;
  readonly amountHeld: bigint;
  readonly reason: SolanaDeferReason;
}

export type DecodedSolanaLog = DecodedSweptLog | DecodedPayoutDeferredLog;

const PROGRAM_DATA_PREFIX = 'Program data: ';
const TEXT_DECODER = new TextDecoder();

function decodeBase64(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function readU64Le(bytes: Uint8Array): bigint {
  if (bytes.length !== 8) {
    throw new RangeError(`Expected 8 bytes for u64 LE (got ${String(bytes.length)})`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, 8);
  return view.getBigUint64(0, true);
}

function isAllZero(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Decodes a single `Program data:` log line emitted by `solana/1`'s `sol_log_data`
 * into either a `DecodedSweptLog` or `DecodedPayoutDeferredLog`, or `null` if the
 * line is not a `zkpay.swept` / `zkpay.deferred` record.
 */
export function parseSolanaLogLine(line: string): DecodedSolanaLog | null {
  if (!line.startsWith(PROGRAM_DATA_PREFIX)) {
    return null;
  }
  const parts = line
    .slice(PROGRAM_DATA_PREFIX.length)
    .trim()
    .split(/\s+/)
    .filter((s) => s.length > 0);
  const firstPart = parts[0];
  if (firstPart === undefined) {
    return null;
  }

  let tag: string;
  try {
    tag = TEXT_DECODER.decode(decodeBase64(firstPart));
  } catch {
    return null;
  }

  if (tag === 'zkpay.swept' && parts.length === 8) {
    const [, p1, p2, p3, p4, p5, p6, p7] = parts;
    if (
      p1 === undefined ||
      p2 === undefined ||
      p3 === undefined ||
      p4 === undefined ||
      p5 === undefined ||
      p6 === undefined ||
      p7 === undefined
    ) {
      return null;
    }
    const versionBytes = decodeBase64(p1);
    const mintBytes = decodeBase64(p2);
    const digestBytes = decodeBase64(p3);
    const destBytes = decodeBase64(p4);
    const merchantBytes = decodeBase64(p5);
    const feeBytes = decodeBase64(p6);
    const feeToBytes = decodeBase64(p7);

    if (
      versionBytes.length !== 1 ||
      mintBytes.length !== 32 ||
      digestBytes.length !== 32 ||
      destBytes.length !== 32 ||
      merchantBytes.length !== 8 ||
      feeBytes.length !== 8 ||
      feeToBytes.length !== 1
    ) {
      return null;
    }

    const version = versionBytes[0];
    const feeToCode = feeToBytes[0];
    if (version === undefined || (feeToCode !== 0 && feeToCode !== 1)) {
      return null;
    }

    return {
      kind: 'swept',
      version,
      mint: formatSolanaAddress(mintBytes),
      isNative: isAllZero(mintBytes),
      digestHex: `0x${bytesToHex(digestBytes)}`,
      destination: formatSolanaAddress(destBytes),
      merchantAmount: readU64Le(merchantBytes),
      fee: readU64Le(feeBytes),
      feeTo: feeToCode === 0 ? 'treasury' : 'destination',
    };
  }

  if (tag === 'zkpay.deferred' && parts.length === 7) {
    const [, p1, p2, p3, p4, p5, p6] = parts;
    if (
      p1 === undefined ||
      p2 === undefined ||
      p3 === undefined ||
      p4 === undefined ||
      p5 === undefined ||
      p6 === undefined
    ) {
      return null;
    }
    const versionBytes = decodeBase64(p1);
    const mintBytes = decodeBase64(p2);
    const digestBytes = decodeBase64(p3);
    const destBytes = decodeBase64(p4);
    const amountBytes = decodeBase64(p5);
    const reasonBytes = decodeBase64(p6);

    if (
      versionBytes.length !== 1 ||
      mintBytes.length !== 32 ||
      digestBytes.length !== 32 ||
      destBytes.length !== 32 ||
      amountBytes.length !== 8 ||
      reasonBytes.length !== 1
    ) {
      return null;
    }

    const version = versionBytes[0];
    const reasonCode = reasonBytes[0];
    if (version === undefined) {
      return null;
    }
    let reason: SolanaDeferReason;
    if (reasonCode === 1) {
      reason = 'destination-below-rent';
    } else if (reasonCode === 2) {
      reason = 'deposit-token-account-frozen';
    } else if (reasonCode === 3) {
      reason = 'destination-frozen';
    } else {
      return null;
    }

    return {
      kind: 'deferred',
      version,
      mint: formatSolanaAddress(mintBytes),
      isNative: isAllZero(mintBytes),
      digestHex: `0x${bytesToHex(digestBytes)}`,
      destination: formatSolanaAddress(destBytes),
      amountHeld: readU64Le(amountBytes),
      reason,
    };
  }

  return null;
}

/** Parses every `zkpay.swept` and `zkpay.deferred` record from transaction log lines. */
export function parseSolanaLogLines(logs: readonly string[]): DecodedSolanaLog[] {
  const decoded: DecodedSolanaLog[] = [];
  for (const line of logs) {
    const parsed = parseSolanaLogLine(line);
    if (parsed !== null) {
      decoded.push(parsed);
    }
  }
  return decoded;
}
