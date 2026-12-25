/** Tags of the terms that every reader of an id understands. */
export const CORE_TERM_TAGS = {
  asset: 0x01,
  amount: 0x02,
  quoteExpiry: 0x03,
} as const;

/** One entry of the list that follows the nonce. */
export interface Term {
  readonly tag: number;
  readonly value: Uint8Array;
}

/** What a payment id says, as raw bytes. How each family writes its fields is in the spec. */
export interface IdFields {
  readonly family: number;
  readonly scheme: number;
  readonly networkRef: Uint8Array;
  /** Names the contract that the deposit address comes from. */
  readonly anchor: Uint8Array;
  /**
   * The merchant's wallet address. An exchange deposit address works only if the exchange needs no
   * memo or tag.
   */
  readonly destination: Uint8Array;
  /** 16 random bytes, which make every id and its deposit address unique. */
  readonly nonce: Uint8Array;
  readonly terms?: readonly Term[];
}

/** What a payer is asked for. Left out of the id when undefined. */
export interface DecodedTerms {
  /** `undefined` for the network's own coin. */
  readonly asset?: Uint8Array;
  /** In the smallest unit. `undefined` for any amount. */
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
  /** `undefined` when nobody has registered the family code. */
  readonly familyName?: string;
  /** Whether the family's rules were checked. */
  readonly familyKnown: boolean;
  /** Whether the anchor, destination and asset were checked. */
  readonly schemeKnown: boolean;
  readonly terms: DecodedTerms;
  readonly unknownTerms: readonly UnknownTerm[];
  /** `false` when the id has a term that a payer must understand and this version does not. */
  readonly payable: boolean;
}
