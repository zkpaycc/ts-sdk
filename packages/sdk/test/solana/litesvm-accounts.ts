import { address, getAddressEncoder, lamports } from '@solana/kit';
import type { LiteSVM } from 'litesvm';
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '../../src/solana/index.js';
import { COMPUTE_BUDGET_PROGRAM } from '../../src/solana/instructions.js';

const ACCOUNT_TYPE_MINT = 1;
const ACCOUNT_TYPE_ACCOUNT = 2;
const MINT_LENGTH = 82;
const TOKEN_ACCOUNT_LENGTH = 165;
const ACCOUNT_TYPE_OFFSET = 165;
const EXTENSIONS_OFFSET = 166;
const CPI_GUARD = 11;
const TRANSFER_HOOK = 14;
const TRANSFER_HOOK_ACCOUNT = 15;

/** It takes any call, so it can stand in for the program of a transfer hook. */
export const HOOK_PROGRAM = COMPUTE_BUDGET_PROGRAM;

export interface TokenAccountFields {
  readonly mint: string;
  readonly owner: string;
  readonly amount: bigint;
  readonly tokenProgram: string;
  readonly frozen?: boolean;
  readonly tlv?: Uint8Array;
}

function encodeAddress(text: string): Uint8Array {
  return Uint8Array.from(getAddressEncoder().encode(address(text)));
}

export function encodeExtension(type: number, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4 + body.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, type, true);
  view.setUint16(2, body.length, true);
  out.set(body, 4);
  return out;
}

/** On a token account whose owner lets no program move the tokens. */
export const CPI_GUARD_EXTENSION = encodeExtension(CPI_GUARD, Uint8Array.of(1));

/** What a mint with a transfer hook and its token accounts hold behind their fields. */
export const HOOK_EXTENSIONS = {
  mint: encodeExtension(
    TRANSFER_HOOK,
    Uint8Array.of(...new Uint8Array(32), ...encodeAddress(HOOK_PROGRAM)),
  ),
  account: encodeExtension(TRANSFER_HOOK_ACCOUNT, new Uint8Array(1)),
};

export function writeAccount(
  svm: LiteSVM,
  accountAddress: string,
  ownerProgram: string,
  data: Uint8Array,
  executable = false,
): void {
  const space = BigInt(data.length);
  svm.setAccount({
    address: address(accountAddress),
    data,
    executable,
    lamports: lamports(svm.minimumBalanceForRentExemption(space)),
    programAddress: address(ownerProgram),
    space,
  });
}

function writeMintFields(data: Uint8Array, decimals: number): void {
  data[44] = decimals;
  data[45] = 1; // is_initialized
}

export function writeClassicMint(svm: LiteSVM, mint: string, decimals = 6): void {
  const data = new Uint8Array(MINT_LENGTH);
  writeMintFields(data, decimals);
  writeAccount(svm, mint, TOKEN_PROGRAM_ID, data);
}

export function writeToken2022Mint(
  svm: LiteSVM,
  mint: string,
  tlv = new Uint8Array(),
  decimals = 6,
): void {
  const data = new Uint8Array(EXTENSIONS_OFFSET + tlv.length);
  writeMintFields(data, decimals);
  data[ACCOUNT_TYPE_OFFSET] = ACCOUNT_TYPE_MINT;
  data.set(tlv, EXTENSIONS_OFFSET);
  writeAccount(svm, mint, TOKEN_2022_PROGRAM_ID, data);
}

export function encodeTokenAccount(fields: Omit<TokenAccountFields, 'tokenProgram'>): Uint8Array {
  const { mint, owner, amount, frozen = false, tlv } = fields;
  const data = new Uint8Array(tlv === undefined ? TOKEN_ACCOUNT_LENGTH : EXTENSIONS_OFFSET + tlv.length);
  data.set(encodeAddress(mint), 0);
  data.set(encodeAddress(owner), 32);
  new DataView(data.buffer).setBigUint64(64, amount, true);
  data[108] = frozen ? 2 : 1;
  if (tlv !== undefined) {
    data[ACCOUNT_TYPE_OFFSET] = ACCOUNT_TYPE_ACCOUNT;
    data.set(tlv, EXTENSIONS_OFFSET);
  }
  return data;
}

export function writeTokenAccount(
  svm: LiteSVM,
  accountAddress: string,
  fields: TokenAccountFields,
): void {
  writeAccount(svm, accountAddress, fields.tokenProgram, encodeTokenAccount(fields));
}

export function readTokenAmount(svm: LiteSVM, accountAddress: string): bigint {
  const account = svm.getAccount(address(accountAddress));
  if (!account.exists || account.data.length < TOKEN_ACCOUNT_LENGTH) return 0n;
  return new DataView(account.data.buffer, account.data.byteOffset + 64, 8).getBigUint64(0, true);
}
