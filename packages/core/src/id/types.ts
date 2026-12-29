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
  /** 16 random bytes, new for every payment, because the deposit address depends on them. */
  readonly nonce: Uint8Array;
  readonly terms?: readonly Term[];
}

export interface DecodedTerms {
  /** `undefined` is the network's own coin. */
  readonly asset?: Uint8Array;
  /** In the smallest unit. `undefined` is any amount. */
  readonly amount?: bigint;
  /** In seconds since 1970. */
  readonly quoteExpiry?: bigint;
}

export interface UnknownTerm extends Term {
  readonly mustUnderstand: boolean;
}

export interface DecodedId {
  readonly format: 0x02;
  readonly fields: Required<IdFields>;
  readonly payload: Uint8Array;
  readonly familyName?: string;
  readonly familyKnown: boolean;
  /** When `false`, nobody checked the anchor, the destination and the asset. */
  readonly schemeKnown: boolean;
  readonly terms: DecodedTerms;
  readonly unknownTerms: readonly UnknownTerm[];
  /** `false` when the id has a term that a payer must understand and this version does not. */
  readonly payable: boolean;
}
