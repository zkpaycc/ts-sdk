import type { AssetRef, DepositExtras, FamilyAdapter, FamilyReader, ListedDeployment } from '../adapter.js';
import type { AddressErrorCode } from '../errors.js';
import type { FamilyName } from '../id/families/codes.js';
import type { DecodedId } from '../id/types.js';

export interface ConformanceValidAddress {
  readonly text: string;
  readonly network: Uint8Array;
  /** What `formatAddress` writes, when that is not `text`. */
  readonly canonicalText?: string;
}

export interface ConformanceInvalidAddress {
  readonly text: string;
  readonly expectedCode: AddressErrorCode;
}

export interface ConformanceToken {
  readonly reference: string;
  /** One of the adapter's `tokenStandards`. */
  readonly standard: string;
}

/** What the checks need to know about an adapter. */
export interface AdapterConformanceFixture<
  F extends FamilyName = FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly adapter: FamilyAdapter<F, R, E>;
  /** Of a scheme that the adapter supports. */
  readonly validId: DecodedId;
  /** Has another contract or network than `validId`. */
  readonly otherId: DecodedId;
  /** Names a contract that is not the zkpay one. */
  readonly invalidAnchorId: DecodedId;
  /** The contract of `validId`, as the registry lists it. */
  readonly deployment: ListedDeployment;
  /** One that this version of the adapter does not know. */
  readonly unknownDeployment: ListedDeployment;
  /** For a family that reads its contract from the chain. */
  readonly reader?: R;
  readonly validAddresses: readonly ConformanceValidAddress[];
  readonly invalidAddresses: readonly ConformanceInvalidAddress[];
  readonly tokens: readonly ConformanceToken[];
  /** The network's own coin and, if the family has tokens, one of them. */
  readonly assets: readonly AssetRef[];
}

export interface ConformanceCheck {
  readonly name: string;
  readonly run: () => Promise<void>;
}
