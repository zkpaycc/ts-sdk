import {
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  type AnchorFailure,
} from './errors.js';
import type { DecodedId, FamilyName, KnownFamilyName } from './id/types.js';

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

/**
 * Canonical refusal codes returned by `FamilyAdapter.checkDestination` (`D-111`, `API-04`, `SDK-02`).
 * Shared across `@zkpay/core`, family adapters, `@zkpay/sdk`, `web`, and `app`.
 */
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
  | { readonly status: 'unchecked'; readonly reason: 'no-check-for-family' | 'reader-failed' };

export type DepositExtras = Record<string, unknown> & {
  /** TON: StateInit BoC; NEAR: canonical raw state init. */
  readonly stateInit?: Uint8Array;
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
  /** Open per-family metadata bag (`D-170`). */
  readonly extras: E;
}

export type PaymentRequest =
  | { readonly kind: 'uri'; readonly uri: string; readonly address: string }
  | { readonly kind: 'address'; readonly address: string; readonly note?: string }
  | { readonly kind: 'server'; readonly endpointPath: string; readonly address: string };

export interface AssetRef {
  /** CAIP-19 asset identifier or documented zkpay spelling (`ID-07`). */
  readonly caip19: string;
  /** Asset term bytes from the payment ID; `null` represents the native coin. */
  readonly raw: Uint8Array | null;
  /** Registry decimals for human display only; protocol amounts are always atomic `bigint`. */
  readonly decimals: number;
}

export interface Balance {
  readonly asset: AssetRef;
  /** Atomic unit balance (`bigint` everywhere; JS `number` is never accepted for amounts). */
  readonly amount: bigint;
  /** Optional chain-specific balance form (e.g. `'coin-objects' | 'address-balance'` on Sui). */
  readonly form?: string;
  /** Account holding the balance when distinct from the deposit address (Solana ATA, TON jetton wallet). */
  readonly account?: string;
}

export interface SweepBatchItem {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly assets: readonly AssetRef[];
}

export interface SweepOptions {
  /** Account that signs and pays network fees. */
  readonly sender: string;
  /** Open per-family fee/compute limit bag (e.g. `gasLimit`, `feeLimitSun`, `computeUnits`). */
  readonly feeLimits?: Readonly<Record<string, bigint | number | undefined>>;
  /** Optional batch items for families supporting multi-deposit sweeps (`eip155` `sweepMany`). */
  readonly batch?: readonly SweepBatchItem[];
}

export interface SweepAssetSummary {
  readonly asset: AssetRef;
  readonly amount: bigint;
  readonly merchant: bigint;
  readonly fee: bigint;
}

export interface UnsignedSweep {
  readonly family: FamilyName;
  /** Family-native unsigned transaction or message set (never signed by sweep builders). */
  readonly payload: unknown;
  readonly summary: {
    readonly destination: string;
    readonly assets: readonly SweepAssetSummary[];
  };
}

// ---------------------------------------------------------------------------
// Per-family minimal read interfaces (`06-sdk.md` "Family adapters")
// ---------------------------------------------------------------------------

export interface Eip155StateOverrideEntry {
  readonly balance?: bigint;
  readonly code?: Uint8Array;
}

export interface Eip155Reader {
  getBalance(address: string): Promise<bigint>;
  getCode(address: string): Promise<Uint8Array>;
  call(params: {
    readonly to: string;
    readonly data: Uint8Array;
    readonly stateOverride?: Readonly<Record<string, Eip155StateOverrideEntry>>;
  }): Promise<Uint8Array>;
}

export interface TronReader {
  chainId(): Promise<bigint>;
  getCode(address20: Uint8Array): Promise<Uint8Array>;
  getBalance(address20: Uint8Array): Promise<bigint>;
  trc20BalanceOf(token20: Uint8Array, owner20: Uint8Array): Promise<bigint>;
  trc10Balance(tokenId: string, owner20: Uint8Array): Promise<bigint>;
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

export interface TvmReader {
  getAccountBalance(address: string): Promise<bigint>;
  runGetMethod(address: string, method: string, stack: readonly unknown[]): Promise<readonly unknown[]>;
  getJettonBalance(jettonWallet: string): Promise<bigint>;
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

export interface NearAccountView {
  readonly amount: bigint;
  readonly codeHash: string;
}

export interface NearReader {
  viewAccount(accountId: string, stateInit?: Uint8Array): Promise<NearAccountView | null>;
  viewGlobalContractCode(hash: Uint8Array): Promise<Uint8Array | null>;
  ftBalanceOf(tokenAccountId: string, accountId: string, stateInit?: Uint8Array): Promise<bigint>;
}

export interface FamilyReaderMap {
  eip155: Eip155Reader;
  tron: TronReader;
  solana: SolanaReader;
  tvm: TvmReader;
  sui: SuiReader;
  near: NearReader;
}

export type FamilyReader<F extends FamilyName = FamilyName> = F extends keyof FamilyReaderMap
  ? FamilyReaderMap[F]
  : Record<string, unknown>;

/**
 * Contract implemented by every `@zkpay/family-*` package (and any custom/future family adapter
 * without modifying `@zkpay/core`, `D-170`).
 */
export interface FamilyAdapter<
  F extends FamilyName = FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly family: F;
  readonly code: number;
  readonly schemes: readonly number[];

  parseAddress(text: string): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;

  checkAnchor(id: DecodedId, ctx?: { readonly reader?: R }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit<E>>;
  paymentRequest(id: DecodedId, deposit: Deposit<E>): PaymentRequest;
  readBalances(deposit: Deposit<E>, assets: readonly AssetRef[], reader: R): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: R): Promise<DestinationCheck>;
  createReader(endpoint: string | readonly string[]): R;
}

/**
 * Heterogeneous adapter view used by `AdapterSet` so adapters with distinct `FamilyReader<F>`
 * and `DepositExtras` types can be stored and routed together without `any`.
 */
export interface AnyFamilyAdapter {
  readonly family: FamilyName;
  readonly code: number;
  readonly schemes: readonly number[];

  parseAddress(text: string): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;

  checkAnchor(id: DecodedId, ctx?: { readonly reader?: unknown }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit>;
  paymentRequest(id: DecodedId, deposit: Deposit): PaymentRequest;
  readBalances(deposit: Deposit, assets: readonly AssetRef[], reader: unknown): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: unknown): Promise<DestinationCheck>;
  createReader(endpoint: string | readonly string[]): unknown;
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

/**
 * Creates an immutable `AdapterSet` that routes decoded payment IDs by family code and scheme.
 * Rejects duplicate family codes or duplicate family names at construction time.
 */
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
