import {
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  type AnchorFailure,
} from './errors.js';
import type { FamilyName } from './id/families/codes.js';
import type { DecodedId } from './id/types.js';
import { MIN_SWEEPABLE_AMOUNT } from './sweep.js';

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
  rejectsNative: 'destination_rejects_native',
  isToken: 'destination_is_token',
  executable: 'destination_executable',
  tokenAccount: 'destination_token_account',
  programOwned: 'destination_program_owned',
  isObject: 'destination_is_object',
} as const;

export type KnownDestinationRefusalCode =
  (typeof DESTINATION_REFUSAL_CODES)[keyof typeof DESTINATION_REFUSAL_CODES];

export type DestinationAccountKind = 'eoa' | 'contract' | 'delegated' | 'unknown';

export type DestinationCheck =
  | {
      readonly status: 'accepted';
      readonly accountKind?: DestinationAccountKind;
      readonly funded?: boolean;
    }
  | {
      readonly status: 'refused';
      readonly code: string;
      readonly accountKind?: DestinationAccountKind;
      readonly funded?: boolean;
    }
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

export interface AssetMetadata {
  readonly caip19: string;
  readonly standard: string;
  readonly decimals: number;
  readonly symbol?: string;
  readonly name?: string;
}

export interface Balance {
  readonly asset: AssetRef;
  readonly amount: bigint;
  readonly account?: string;
  /** Optional chain-specific breakdown summing to `amount` (e.g. Sui `coinObjects` + `addressBalance`). */
  readonly parts?: Readonly<Record<string, bigint>>;
}

export function totalBalance(balances: readonly Balance[], caip19?: string): bigint {
  return balances.reduce(
    (sum, balance) =>
      caip19 === undefined || balance.asset.caip19 === caip19 ? sum + balance.amount : sum,
    0n,
  );
}

export function hasSweepableBalance(
  balances: readonly Balance[],
  minAmount: bigint = MIN_SWEEPABLE_AMOUNT,
): boolean {
  return balances.some((balance) => balance.amount >= minAmount);
}

export type ReaderFinality = 'confirmed' | 'safe' | 'finalized' | { readonly depth: number };

export interface ReaderOptions {
  /** Without it, nothing checks which network an endpoint serves. */
  readonly network?: Uint8Array;
  /** Without it, the newest block counts too, which the network can still drop. */
  readonly finality?: ReaderFinality;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
}

export interface ListedDeployment {
  readonly anchor: string;
  readonly treasury?: string;
  readonly packageId?: string;
  readonly rootId?: string;
  readonly registries?: readonly string[];
}

export interface FamilyAdapter<
  F extends FamilyName = FamilyName,
  R = unknown,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly family: F;
  readonly code: number;
  readonly schemes: readonly number[];
  readonly tokenStandards: Readonly<Record<string, string>>;
  readonly nativeDecimals?: number;
  readonly addressCaseSensitive?: boolean;

  parseAddress(text: string, network?: Uint8Array): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;
  parseAnchor?(text: string): Uint8Array;
  formatAnchor?(bytes: Uint8Array, network: Uint8Array): string;
  encodeToken(reference: string, standard: string): Uint8Array;
  formatToken?(bytes: Uint8Array, network: Uint8Array): string;

  deploymentConstants(deployment: ListedDeployment): SchemeConstants;
  matchesDeployment?(anchor: Uint8Array, deployment: ListedDeployment): boolean;
  checkAnchor(id: DecodedId, ctx?: { readonly reader?: R }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit<E>>;
  paymentRequest(id: DecodedId, deposit: Deposit<E>): PaymentRequest;
  readBalances(deposit: Deposit<E>, assets: readonly AssetRef[], reader: R): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: R): Promise<DestinationCheck>;
  inspectAsset?(asset: AssetRef, reader: R): Promise<AssetMetadata | null>;
  createReader(endpoint: string | readonly string[], options?: ReaderOptions): R;
}

export interface AnyFamilyAdapter {
  readonly family: FamilyName;
  readonly code: number;
  readonly schemes: readonly number[];
  readonly tokenStandards: Readonly<Record<string, string>>;
  readonly nativeDecimals?: number;
  readonly addressCaseSensitive?: boolean;

  parseAddress(text: string, network?: Uint8Array): Uint8Array;
  formatAddress(bytes: Uint8Array, network: Uint8Array): string;
  parseAnchor?(text: string): Uint8Array;
  formatAnchor?(bytes: Uint8Array, network: Uint8Array): string;
  encodeToken(reference: string, standard: string): Uint8Array;
  formatToken?(bytes: Uint8Array, network: Uint8Array): string;

  deploymentConstants(deployment: ListedDeployment): SchemeConstants;
  matchesDeployment?(anchor: Uint8Array, deployment: ListedDeployment): boolean;
  checkAnchor(id: DecodedId, ctx?: { readonly reader?: unknown }): Promise<AnchorCheck>;
  deriveDeposit(id: DecodedId, anchor: VerifiedAnchor): Promise<Deposit>;
  paymentRequest(id: DecodedId, deposit: Deposit): PaymentRequest;
  readBalances(deposit: Deposit, assets: readonly AssetRef[], reader: unknown): Promise<readonly Balance[]>;
  checkDestination(destination: Uint8Array, network: Uint8Array, reader: unknown): Promise<DestinationCheck>;
  inspectAsset?(asset: AssetRef, reader: unknown): Promise<AssetMetadata | null>;
  createReader(endpoint: string | readonly string[], options?: ReaderOptions): unknown;
}

export interface AdapterSet {
  getByCode(code: number): AnyFamilyAdapter | undefined;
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

  return {
    getByCode(code: number): AnyFamilyAdapter | undefined {
      return byCode.get(code);
    },
    getByFamily(family: FamilyName): AnyFamilyAdapter | undefined {
      return byFamily.get(family);
    },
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
