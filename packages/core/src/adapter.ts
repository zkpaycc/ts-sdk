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
  readonly anchor: Uint8Array;
  readonly network: Uint8Array;
  readonly source: 'offline' | 'chain' | 'registry';
  readonly constants: SchemeConstants;
}

export interface VerifiedAnchor extends VerifiedAnchorFields {
  readonly [verifiedAnchorBrand]: true;
}

export type AnchorCheck =
  | { readonly status: 'verified'; readonly anchor: VerifiedAnchor }
  | { readonly status: 'unsupported'; readonly reason: AnchorFailure }
  | {
      readonly status: 'unchecked';
      readonly reason: 'no-reader' | 'reader-failed';
      readonly cause?: unknown;
    };

export const DESTINATION_REFUSAL_CODES = {
  eip155: {
    rejectsNative: 'destination_rejects_native',
    isToken: 'destination_is_token',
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
      readonly cause?: unknown;
    };

export type DepositExtras = Record<string, unknown> & {
  readonly tokenAccounts?: Readonly<Record<string, string>>;
  readonly registryId?: string;
};

export interface Deposit<E extends Record<string, unknown> = DepositExtras> {
  readonly family: FamilyName;
  readonly scheme: number;
  readonly address: string;
  readonly raw: Uint8Array;
  readonly extras: E;
}

export type PaymentRequest =
  | { readonly kind: 'uri'; readonly uri: string; readonly address: string }
  | { readonly kind: 'address'; readonly address: string };

export interface AssetRef {
  readonly caip19: string;
  /** `null` is the network's own coin. */
  readonly raw: Uint8Array | null;
  readonly decimals: number | undefined;
}

export interface Balance {
  readonly asset: AssetRef;
  readonly amount: bigint;
  /** On Sui, `coin-objects` or `address-balance`. An asset has a row for each, so add them up. */
  readonly form?: string;
  readonly account?: string;
}

export interface Eip155StateOverrideEntry {
  readonly balance?: bigint;
  readonly code?: Uint8Array;
}

export interface Eip155Call {
  readonly to: string;
  readonly data: Uint8Array;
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
  readonly immutable: boolean;
  readonly linkage?: readonly string[];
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

export type ReaderFinality = 'confirmed' | 'safe' | 'finalized' | { readonly depth: number };

export interface ReaderOptions {
  /** Without it, nothing checks which network an endpoint serves. */
  readonly network?: Uint8Array;
  /** Without it, the newest block counts too, which the network can still drop. */
  readonly finality?: ReaderFinality;
}

export interface FamilyReaderMap {
  eip155: Eip155Reader;
  solana: SolanaReader;
  sui: SuiReader;
}

export type FamilyReader<F extends FamilyName = FamilyName> = F extends keyof FamilyReaderMap
  ? FamilyReaderMap[F]
  : Record<string, unknown>;

export interface ListedDeployment {
  readonly anchor: string;
  readonly treasury?: string;
  readonly packageId?: string;
}

export interface FamilyAdapter<
  F extends FamilyName = FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly family: F;
  readonly code: number;
  readonly schemes: readonly number[];
  readonly tokenStandards: Readonly<Record<string, string>>;

  parseAddress(text: string): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;
  encodeToken(reference: string, standard: string): Uint8Array;

  deploymentConstants(deployment: ListedDeployment): SchemeConstants;
  checkAnchor(id: DecodedId, ctx?: { readonly reader?: R }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit<E>>;
  paymentRequest(id: DecodedId, deposit: Deposit<E>): PaymentRequest;
  readBalances(deposit: Deposit<E>, assets: readonly AssetRef[], reader: R): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: R): Promise<DestinationCheck>;
  createReader(endpoint: string | readonly string[], options?: ReaderOptions): R;
}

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
  getByCode(code: number): AnyFamilyAdapter | undefined;
  getByFamily<F extends KnownFamilyName>(family: F): FamilyAdapter<F> | undefined;
  getByFamily(family: FamilyName): AnyFamilyAdapter | undefined;
  has(familyOrCode: FamilyName | number): boolean;
  forId(id: DecodedId): AnyFamilyAdapter;
  list(): readonly AnyFamilyAdapter[];
}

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
