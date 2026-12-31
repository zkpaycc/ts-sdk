import {
  FAMILY_CODES,
  UnsupportedAnchorError,
  type AnchorCheck,
  type AnchorFailure,
  type DecodedId,
  type ListedDeployment,
  type SchemeConstants,
  type SuiReader,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { bytesEqual } from '@zkpay/core/bytes';
import { formatSuiAddress } from './address.js';
import { chainIdentifierToNetworkRef } from './network.js';
import { findPackageFailure, parseRegistryPackageId } from './package-check.js';
import { schemeConstants } from './scheme.js';

export interface SuiObjectMetadata {
  readonly ownerType: string;
}

/** The fees stay in the contract, so a listing with a treasury is for another one. */
export function deploymentConstants({
  anchor,
  packageId,
  treasury,
}: ListedDeployment): SchemeConstants {
  if (treasury !== undefined) {
    throw new UnsupportedAnchorError(
      `This version of @zkpay/sdk does not know the contract ${anchor}. Update @zkpay/sdk to the latest version.`,
      'anchor-mismatch',
    );
  }
  return {
    ...schemeConstants(),
    registryId: anchor,
    ...(packageId === undefined ? {} : { packageId }),
  };
}

function unsupported(reason: AnchorFailure): AnchorCheck {
  return { status: 'unsupported', reason };
}

async function checkOnChain({ fields }: DecodedId, reader: SuiReader): Promise<AnchorCheck> {
  const { networkRef, anchor } = fields;
  if (!bytesEqual(chainIdentifierToNetworkRef(await reader.chainIdentifier()), networkRef)) {
    return unsupported('network-mismatch');
  }
  const registryId = formatSuiAddress(anchor);
  const registry = await reader.getObject(registryId);
  if (registry === null) return unsupported('not-deployed');
  const { ownerType } = registry.content as SuiObjectMetadata;
  const packageId = parseRegistryPackageId(registry.type ?? '');
  if (packageId === null || ownerType !== 'Shared') return unsupported('anchor-mismatch');

  const suiPackage = await reader.getPackage(packageId);
  if (suiPackage === null) return unsupported('not-deployed');
  const failure = findPackageFailure(packageId, suiPackage);
  if (failure !== undefined) return unsupported(failure);

  const verified = issueVerifiedAnchor({
    family: 'sui',
    scheme: 1,
    anchor,
    network: networkRef,
    source: 'chain',
    constants: { ...schemeConstants(), registryId, packageId },
  });
  return { status: 'verified', anchor: verified };
}

export async function checkAnchor(id: DecodedId, reader?: SuiReader): Promise<AnchorCheck> {
  if (id.fields.family !== FAMILY_CODES.sui) return unsupported('anchor-mismatch');
  if (id.fields.scheme !== 1) return unsupported('unknown-scheme');
  if (reader === undefined) return { status: 'unchecked', reason: 'no-reader' };
  try {
    return await checkOnChain(id, reader);
  } catch (cause: unknown) {
    return { status: 'unchecked', reason: 'reader-failed', cause };
  }
}
