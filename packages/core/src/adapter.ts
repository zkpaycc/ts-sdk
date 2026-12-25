import {
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  type AnchorFailure,
} from './errors.js';
import type { FamilyName, KnownFamilyName } from './id/families/codes.js';
import type { DecodedId } from './id/types.js';

declare const verifiedAnchorBrand: unique symbol;

export type SchemeConstants = Readonly<Record<string, Uint8Array | string | number | boolean>>;

export interface VerifiedAnchorFields {
  readonly family: FamilyName;
  readonly scheme: number;
  /** The payment ID's anchor bytes covered by this verification. */
  readonly anchor: Uint8Array;
  /** The payment ID's network ref bytes covered by this verification. */
  readonly network: Uint8Array;
  readonly source: 'offline' | 'chain' | 'registry';
  /** Scheme constants required by `deriveDeposit` (e.g. implementation address, code cell, registry ID). */
  readonly constants: SchemeConstants;
}

/**
 * Branded witness produced only by `issueVerifiedAnchor` (`@zkpay/core/adapter-internal`).
 * `FamilyAdapter.deriveDeposit` accepts only a `VerifiedAnchor` matching the exact ID being derived.
 *
 * Prevents accidental omission of anchor verification; not a cryptographic security boundary.
 */
export interface VerifiedAnchor extends VerifiedAnchorFields {
  readonly [verifiedAnchorBrand]: true;
}

export type AnchorCheck =
  | { readonly status: 'verified'; readonly anchor: VerifiedAnchor }
  | { readonly status: 'unsupported'; readonly reason: AnchorFailure }
  | {
      readonly status: 'unchecked';
      readonly reason: 'no-reader' | 'reader-failed';
      /** The error behind `reader-failed`, when the adapter reports it. */
      readonly cause?: unknown;
    };

/** Why `FamilyAdapter.checkDestination` refuses a destination, by family. */
export const DESTINATION_REFUSAL_CODES = {
  eip155: {
    rejectsNative: 'destination_rejects_native',
  },
  solana: {
    executable: 'destination_executable',
    tokenAccount: 'destination_token_account',
    programOwned: 'destination_program_owned',
  },
  sui: {
    isObject: 'destination_is_object',
  },
} as const;

export type KnownDestinationRefusalCode =
  | (typeof DESTINATION_REFUSAL_CODES.eip155)[keyof typeof DESTINATION_REFUSAL_CODES.eip155]
  | (typeof DESTINATION_REFUSAL_CODES.solana)[keyof typeof DESTINATION_REFUSAL_CODES.solana]
  | (typeof DESTINATION_REFUSAL_CODES.sui)[keyof typeof DESTINATION_REFUSAL_CODES.sui];

export type DestinationCheck =
  | { readonly status: 'accepted' }
  | { readonly status: 'refused'; readonly code: string }
  | {
      readonly status: 'unchecked';
      readonly reason: 'no-check-for-family' | 'reader-failed';
      /** The error behind `reader-failed`, when the adapter reports it. */
      readonly cause?: unknown;
    };

export type DepositExtras = Record<string, unknown> & {
  /** Solana: CAIP-19 -> deposit ATA under the asset's token program. */
  readonly tokenAccounts?: Readonly<Record<string, string>>;
  /** Sui: the registry object ID the derived deposit derives from. */
  readonly registryId?: string;
};

export interface Deposit<E extends Record<string, unknown> = DepositExtras> {
  readonly family: FamilyName;
  readonly scheme: number;
  /** Canonical formatted deposit address (`formatAddress` output). */
  readonly address: string;
  /** Raw deposit address bytes. */
  readonly raw: Uint8Array;
  /** What only this family has, such as the token accounts on Solana. */
  readonly extras: E;
}

export type PaymentRequest =
  | { readonly kind: 'uri'; readonly uri: string; readonly address: string }
  | { readonly kind: 'address'; readonly address: string; readonly note?: string };

export interface AssetRef {
  /** The CAIP-19 id. */
  readonly caip19: string;
  /** The asset term of a payment id. `null` is the network's own coin. */
  readonly raw: Uint8Array | null;
  /** For showing an amount to people. `undefined` when nobody said how many the token has. */
  readonly decimals: number | undefined;
}

export interface Balance {
  readonly asset: AssetRef;
  /** Atomic unit balance (`bigint` everywhere; JS `number` is never accepted for amounts). */
  readonly amount: bigint;
  /** Optional chain-specific balance form (e.g. `'coin-objects' | 'address-balance'` on Sui). */
  readonly form?: string;
  /** Account holding the balance when distinct from the deposit address (Solana ATA). */
  readonly account?: string;
}

export interface Eip155StateOverrideEntry {
  readonly balance?: bigint;
  readonly code?: Uint8Array;
}

export interface Eip155Call {
  readonly to: string;
  readonly data: Uint8Array;
  /** Without it, the node gives the call as much as it allows. */
  readonly gas?: bigint;
  readonly stateOverride?: Readonly<Record<string, Eip155StateOverrideEntry>>;
}

export interface Eip155Reader {
  getBalance(address: string): Promise<bigint>;
  getCode(address: string): Promise<Uint8Array>;
  call(params: Eip155Call): Promise<Uint8Array>;
}

export interface SolanaAccountInfo {
  readonly lamports: bigint;
  readonly owner: string;
  readonly executable: boolean;
  readonly data: Uint8Array;
}

export interface SolanaReader {
  getGenesisHash(): Promise<string>;
  getAccountInfo(address: string): Promise<SolanaAccountInfo | null>;
  getBalance(address: string): Promise<bigint>;
  getTokenAccountBalance(ata: string): Promise<bigint | null>;
  getSignaturesForAddress(address: string, opts?: { readonly limit?: number }): Promise<readonly string[]>;
}

export interface SuiCoinObject {
  readonly coinObjectId: string;
  readonly version: string;
  readonly digest: string;
  readonly balance: bigint;
}

export interface SuiObjectInfo {
  readonly objectId: string;
  readonly type?: string;
  readonly content?: unknown;
}

export interface SuiPackageInfo {
  readonly packageId: string;
  readonly modules: Readonly<Record<string, Uint8Array>>;
  /**
   * `true` only when the transaction that published the package proves that nobody can upgrade it.
   * `SuiReader.getPackage` throws when it cannot read that transaction.
   */
  readonly immutable: boolean;
}

export interface SuiBalanceBreakdown {
  readonly totalBalance: bigint;
  readonly coinObjectsBalance: bigint;
  readonly addressBalance: bigint;
}

export interface SuiReader {
  chainIdentifier(): Promise<string>;
  getObject(id: string): Promise<SuiObjectInfo | null>;
  getPackage(id: string): Promise<SuiPackageInfo | null>;
  listCoins(owner: string, coinType: string): Promise<readonly SuiCoinObject[]>;
  getBalance(owner: string, coinType: string): Promise<SuiBalanceBreakdown>;
}

export interface ReaderOptions {
  /** Network ref that every endpoint must serve. The reader refuses the others. */
  readonly network?: Uint8Array;
  /** Without it, the reader also counts the newest block, which the network can still drop. */
  readonly finality?: 'safe' | 'finalized';
}

export interface FamilyReaderMap {
  eip155: Eip155Reader;
  solana: SolanaReader;
  sui: SuiReader;
}

export type FamilyReader<F extends FamilyName = FamilyName> = F extends keyof FamilyReaderMap
  ? FamilyReaderMap[F]
  : Record<string, unknown>;

/** What a registry lists about one deployed contract scheme. */
export interface ListedDeployment {
  readonly anchor: string;
  readonly treasury: string;
  /** On Sui, the package that holds the contract. */
  readonly packageId?: string;
}

/**
 * Everything zkpay needs to know about one chain family. `@zkpay/sdk` has the adapters for the
 * launched ones, and another family needs only another adapter.
 */
export interface FamilyAdapter<
  F extends FamilyName = FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly family: F;
  readonly code: number;
  readonly schemes: readonly number[];
  /** The token standards of this family, each with the asset namespace that CAIP-19 has for it. */
  readonly tokenStandards: Readonly<Record<string, string>>;

  parseAddress(text: string): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;
  /** Writes a token as the asset term of a payment id. Throws `AddressError` for a malformed one. */
  encodeToken(reference: string, standard: string): Uint8Array;

  /**
   * The constants that `deriveDeposit` and the sweep builders need for a deployment the registry
   * lists. Throws `UnsupportedAnchorError` for one that this adapter was not built for.
   */
  deploymentConstants(deployment: ListedDeployment): SchemeConstants;
  checkAnchor(id: DecodedId, ctx?: { readonly reader?: R }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit<E>>;
  paymentRequest(id: DecodedId, deposit: Deposit<E>): PaymentRequest;
  readBalances(deposit: Deposit<E>, assets: readonly AssetRef[], reader: R): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: R): Promise<DestinationCheck>;
  createReader(endpoint: string | readonly string[], options?: ReaderOptions): R;
}

/** An adapter of any family, so that adapters with different readers fit into one list. */
export interface AnyFamilyAdapter {
  readonly family: FamilyName;
  readonly code: number;
  readonly schemes: readonly number[];
  readonly tokenStandards: Readonly<Record<string, string>>;

  parseAddress(text: string): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;
  encodeToken(reference: string, standard: string): Uint8Array;

  deploymentConstants(deployment: ListedDeployment): SchemeConstants;
  checkAnchor(id: DecodedId, ctx?: { readonly reader?: unknown }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit>;
  paymentRequest(id: DecodedId, deposit: Deposit): PaymentRequest;
  readBalances(deposit: Deposit, assets: readonly AssetRef[], reader: unknown): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: unknown): Promise<DestinationCheck>;
  createReader(endpoint: string | readonly string[], options?: ReaderOptions): unknown;
}

export interface AdapterSet {
  /** Returns the adapter registered for a numeric family code, or `undefined`. */
  getByCode(code: number): AnyFamilyAdapter | undefined;
  /** Returns the adapter registered for a family name, or `undefined`. */
  getByFamily<F extends KnownFamilyName>(family: F): FamilyAdapter<F> | undefined;
  getByFamily(family: FamilyName): AnyFamilyAdapter | undefined;
  /** Returns `true` if an adapter is registered for the given family name or code. */
  has(familyOrCode: FamilyName | number): boolean;
  /**
   * Routes a decoded payment ID to its adapter by family code.
   * Throws `UnsupportedFamilyError` if no adapter handles the family, or
   * `UnsupportedSchemeError` if the adapter does not support `id.fields.scheme`.
   */
  forId(id: DecodedId): AnyFamilyAdapter;
  /** Returns all registered adapters in registration order. */
  list(): readonly AnyFamilyAdapter[];
}

/** Finds the adapter of a payment id. Throws when two adapters are for the same family. */
export function createAdapterSet(adapters: readonly AnyFamilyAdapter[]): AdapterSet {
  const byCode = new Map<number, AnyFamilyAdapter>();
  const byFamily = new Map<string, AnyFamilyAdapter>();
  const ordered: AnyFamilyAdapter[] = [];

  for (const adapter of adapters) {
    if (byCode.has(adapter.code)) {
      throw new RangeError(`Duplicate family adapter registered for code 0x${adapter.code.toString(16)}`);
    }
    if (byFamily.has(adapter.family)) {
      throw new RangeError(`Duplicate family adapter registered for family "${adapter.family}"`);
    }
    byCode.set(adapter.code, adapter);
    byFamily.set(adapter.family, adapter);
    ordered.push(adapter);
  }

  function getByFamily(family: FamilyName): AnyFamilyAdapter | undefined {
    return byFamily.get(family);
  }

  return {
    getByCode(code: number): AnyFamilyAdapter | undefined {
      return byCode.get(code);
    },
    getByFamily,
    has(familyOrCode: FamilyName | number): boolean {
      return typeof familyOrCode === 'number'
        ? byCode.has(familyOrCode)
        : byFamily.has(familyOrCode);
    },
    forId(id: DecodedId): AnyFamilyAdapter {
      const adapter = byCode.get(id.fields.family);
      if (adapter === undefined) {
        throw new UnsupportedFamilyError(id.familyName ?? id.fields.family);
      }
      if (!adapter.schemes.includes(id.fields.scheme)) {
        throw new UnsupportedSchemeError(adapter.family, id.fields.scheme);
      }
      return adapter;
    },
    list(): readonly AnyFamilyAdapter[] {
      return ordered.slice();
    },
  };
}
