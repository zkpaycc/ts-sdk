import { address, getAddressEncoder, lamports } from '@solana/kit';
import type { LiteSVM } from 'litesvm';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

const ACCOUNT_TYPE_MINT = 1;
const ACCOUNT_TYPE_ACCOUNT = 2;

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

export function writeAccount(
  svm: LiteSVM,
  accountAddress: string,
  ownerProgram: string,
  data: Uint8Array,
): void {
  const space = BigInt(data.length);
  svm.setAccount({
    address: address(accountAddress),
    data,
    executable: false,
    lamports: lamports(svm.minimumBalanceForRentExemption(space)),
    programAddress: address(ownerProgram),
    space,
  });
}

export function writeClassicMint(svm: LiteSVM, mint: string, decimals = 6): void {
  const data = new Uint8Array(82);
  data[44] = decimals;
  data[45] = 1; // is_initialized
  writeAccount(svm, mint, TOKEN_PROGRAM, data);
}

export function writeToken2022MintWithTlv(
  svm: LiteSVM,
  mint: string,
  tlv: Uint8Array,
  decimals = 6,
): void {
  const data = new Uint8Array(166 + tlv.length);
  data[44] = decimals;
  data[45] = 1; // is_initialized
  data[165] = ACCOUNT_TYPE_MINT;
  data.set(tlv, 166);
  writeAccount(svm, mint, TOKEN_2022_PROGRAM, data);
}

export function encodeTokenAccount(fields: Omit<TokenAccountFields, 'tokenProgram'>): Uint8Array {
  const extensionsLength = fields.tlv === undefined ? 0 : 1 + fields.tlv.length;
  const data = new Uint8Array(165 + extensionsLength);
  data.set(encodeAddress(fields.mint), 0);
  data.set(encodeAddress(fields.owner), 32);
  new DataView(data.buffer).setBigUint64(64, fields.amount, true);
  data[108] = fields.frozen === true ? 2 : 1;
  if (fields.tlv !== undefined) {
    data[165] = ACCOUNT_TYPE_ACCOUNT;
    data.set(fields.tlv, 166);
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
  if (!account.exists || account.data.length < 72) return 0n;
  return new DataView(account.data.buffer, account.data.byteOffset + 64, 8).getBigUint64(0, true);
}
