import { sha256 } from '@noble/hashes/sha2.js';
import type { AnchorFailure, SolanaAccountInfo } from '@zkpay/core';
import { bytesToHex } from '@zkpay/core/bytes';
import { formatSolanaAddress } from './address.js';
import { readUint32, readUint64 } from '../little-endian.js';
import { BPF_LOADER_UPGRADEABLE_ID } from './programs.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';

const PROGRAM_STATE = 2;
const PROGRAM_DATA_STATE = 3;
const PROGRAM_LENGTH = 36;
const SLOT_OFFSET = 4;
const AUTHORITY_OFFSET = 12;
const CODE_OFFSET = 45;

/** Hashes like `solana-verify`, which leaves out the zero bytes that pad the account. */
export function computeSolanaProgramHash(elf: Uint8Array): {
  readonly programHash: string;
  readonly strippedLength: number;
} {
  let length = elf.length;
  while (length > 0 && elf[length - 1] === 0) length -= 1;
  return { programHash: bytesToHex(sha256(elf.subarray(0, length))), strippedLength: length };
}

function isLoaderAccount(info: SolanaAccountInfo, state: number, minLength: number): boolean {
  return (
    info.owner === BPF_LOADER_UPGRADEABLE_ID &&
    info.data.length >= minLength &&
    readUint32(info.data) === state
  );
}

/** The account that holds the code, or `null` when this account is no upgradeable program. */
export function readProgramDataAddress(program: SolanaAccountInfo): string | null {
  return isLoaderAccount(program, PROGRAM_STATE, PROGRAM_LENGTH)
    ? formatSolanaAddress(program.data.slice(SLOT_OFFSET, PROGRAM_LENGTH))
    : null;
}

export type ProgramCodeCheck =
  | { readonly ok: true; readonly deploySlot: bigint }
  | { readonly ok: false; readonly reason: AnchorFailure };

/** Confirms that nobody can change the program and that it runs the code of the scheme. */
export function checkProgramCode(programData: SolanaAccountInfo | null): ProgramCodeCheck {
  if (programData === null) return { ok: false, reason: 'not-deployed' };
  if (!isLoaderAccount(programData, PROGRAM_DATA_STATE, CODE_OFFSET)) {
    return { ok: false, reason: 'anchor-mismatch' };
  }
  const { data } = programData;
  if (data[AUTHORITY_OFFSET] !== 0) return { ok: false, reason: 'upgradeable' };
  const elf = data.subarray(CODE_OFFSET);
  const isSchemeCode =
    elf.length >= SOLANA_1_SCHEME.elfLength &&
    computeSolanaProgramHash(elf).programHash === SOLANA_1_SCHEME.programHash;
  return isSchemeCode
    ? { ok: true, deploySlot: readUint64(data, SLOT_OFFSET) }
    : { ok: false, reason: 'code-mismatch' };
}
