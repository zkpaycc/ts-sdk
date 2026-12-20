import type { IdError } from '../errors.js';

export type KnownFamilyName = 'eip155' | 'tron' | 'solana' | 'tvm' | 'sui' | 'near';

/** Open family name string so adding a 7th family requires zero `@zkpay/core` edits (D-170). */
export type FamilyName = string;

export type FamilyStatus = 'launch' | 'later' | 'experimental' | 'reserved' | 'escape';

export interface FamilyTableEntry {
  readonly code: number;
  readonly name: string;
  readonly status: FamilyStatus;
  readonly networkRef: string;
}

/** Family code table matching `spec/id/families.csv` (read-only data, never renumbered). */
export const FAMILIES: readonly FamilyTableEntry[] = [
  { code: 0x00, name: '-', status: 'reserved', networkRef: 'none' },
  { code: 0x01, name: 'eip155', status: 'launch', networkRef: 'uint:1-32' },
  { code: 0x02, name: 'tron', status: 'launch', networkRef: 'uint:1-32' },
  { code: 0x03, name: 'solana', status: 'launch', networkRef: 'bytes:32' },
  { code: 0x04, name: 'tvm', status: 'launch', networkRef: 'int32' },
  { code: 0x05, name: 'sui', status: 'launch', networkRef: 'bytes:4' },
  { code: 0x06, name: 'aptos', status: 'later', networkRef: 'draft' },
  { code: 0x07, name: 'starknet', status: 'later', networkRef: 'draft' },
  { code: 0x08, name: 'near', status: 'launch', networkRef: 'ascii:1-32' },
  { code: 0x09, name: 'stellar', status: 'experimental', networkRef: 'draft' },
  { code: 0x0a, name: 'cosmwasm', status: 'experimental', networkRef: 'draft' },
  { code: 0x0b, name: 'cardano', status: 'reserved', networkRef: 'none' },
  { code: 0x0c, name: 'algorand', status: 'reserved', networkRef: 'none' },
  { code: 0x0d, name: 'bip122', status: 'reserved', networkRef: 'none' },
  { code: 0xff, name: 'escape', status: 'escape', networkRef: 'none' },
] as const;

const FAMILY_TABLE_NAME_BY_CODE: ReadonlyMap<number, string> = new Map(
  FAMILIES.filter((entry) => entry.name !== '-' && entry.name !== 'escape').map((entry) => [
    entry.code,
    entry.name,
  ]),
);

/** Returns the assigned family name from `FAMILIES` (`spec/id/families.csv`), or `undefined` if unassigned. */
export function familyNameByCode(code: number): string | undefined {
  return FAMILY_TABLE_NAME_BY_CODE.get(code);
}

export const FAMILY_CODES = {
  eip155: 0x01,
  tron: 0x02,
  solana: 0x03,
  tvm: 0x04,
  sui: 0x05,
  near: 0x08,
} as const;

export const FAMILY_NAMES_BY_CODE: Readonly<Record<number, KnownFamilyName>> = {
  0x01: 'eip155',
  0x02: 'tron',
  0x03: 'solana',
  0x04: 'tvm',
  0x05: 'sui',
  0x08: 'near',
};

export const FAMILY_CODES_BY_NAME: Readonly<Record<KnownFamilyName, number>> = {
  eip155: 0x01,
  tron: 0x02,
  solana: 0x03,
  tvm: 0x04,
  sui: 0x05,
  near: 0x08,
};

export const CORE_TERM_TAGS = {
  asset: 0x01,
  amount: 0x02,
  quoteExpiry: 0x03,
} as const;

export interface Term {
  readonly tag: number;
  readonly value: Uint8Array;
}

export interface IdFields {
  readonly family: number;
  readonly scheme: number;
  readonly networkRef: Uint8Array;
  readonly anchor: Uint8Array;
  readonly destination: Uint8Array;
  readonly nonce: Uint8Array;
  readonly terms?: readonly Term[];
}

export interface DecodedTerms {
  readonly asset?: Uint8Array;
  readonly amount?: bigint;
  readonly quoteExpiry?: bigint;
}

export interface UnknownTerm extends Term {
  readonly mustUnderstand: boolean;
}

export interface DecodedId {
  readonly format: 0x02;
  readonly fields: {
    readonly family: number;
    readonly scheme: number;
    readonly networkRef: Uint8Array;
    readonly anchor: Uint8Array;
    readonly destination: Uint8Array;
    readonly nonce: Uint8Array;
    readonly terms: readonly Term[];
  };
  readonly payload: Uint8Array;
  readonly familyName?: string;
  readonly familyKnown: boolean;
  readonly schemeKnown: boolean;
  readonly terms: DecodedTerms;
  readonly unknownTerms: readonly UnknownTerm[];
  readonly payable: boolean;
}

export type Candidate =
  | { readonly kind: 'chainRequest'; readonly family: string; readonly address: string; readonly raw: string }
  | { readonly kind: 'txHash'; readonly families: readonly string[]; readonly hash: string }
  | { readonly kind: 'address'; readonly family: string; readonly address: string }
  | { readonly kind: 'paymentRef'; readonly ref: string; readonly needsServer: true }
  | { readonly kind: 'digest'; readonly digest: string; readonly needsServer: true }
  | { readonly kind: 'shortLink'; readonly url: string; readonly needsServer: true };

export type ParseResult =
  | { readonly kind: 'id'; readonly id: DecodedId; readonly from: 'text' | 'url' }
  | { readonly kind: 'order'; readonly ids: readonly (DecodedId | IdError)[] }
  | { readonly kind: 'error'; readonly error: IdError }
  | { readonly kind: 'candidates'; readonly items: readonly Candidate[] }
  | { readonly kind: 'unknown' };
