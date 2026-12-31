import type { AssetRef, DepositExtras, FamilyAdapter, FamilyReader, ListedDeployment } from '../adapter.js';
import type { AddressErrorCode } from '../errors.js';
import type { FamilyName } from '../id/families/codes.js';
import type { DecodedId } from '../id/types.js';

export interface ConformanceValidAddress {
  readonly text: string;
  readonly network: Uint8Array;
  readonly canonicalText?: string;
}

export interface ConformanceInvalidAddress {
  readonly text: string;
  readonly expectedCode: AddressErrorCode;
}

export interface ConformanceToken {
  readonly reference: string;
  readonly standard: string;
}

export interface AdapterConformanceFixture<
  F extends FamilyName = FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly adapter: FamilyAdapter<F, R, E>;
  readonly validId: DecodedId;
  readonly otherId: DecodedId;
  readonly invalidAnchorId: DecodedId;
  readonly deployment: ListedDeployment;
  /** Left out when an adapter can't tell a listed contract that it doesn't know. */
  readonly unknownDeployment?: ListedDeployment;
  readonly reader?: R;
  readonly validAddresses: readonly ConformanceValidAddress[];
  readonly invalidAddresses: readonly ConformanceInvalidAddress[];
  readonly tokens: readonly ConformanceToken[];
  readonly assets: readonly AssetRef[];
}

export interface ConformanceCheck {
  readonly name: string;
  readonly run: () => Promise<void>;
}
