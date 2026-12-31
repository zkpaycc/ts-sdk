import {
  FAMILY_CODES,
  type AnchorCheck,
  type AnchorFailure,
  type DecodedId,
  type ListedDeployment,
  type SchemeConstants,
  type SuiReader,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { bytesEqual } from '@zkpay/core/bytes';
import { formatSuiAddress, normalizeSuiAddress, parseSuiAddress } from './address.js';
import { chainIdentifierToNetworkRef } from './network.js';
import { findPublishFailure } from './publish.js';
import { schemeConstants } from './scheme.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const REGISTRY_TYPE = `::${SUI_1_SCHEME.registryModule}::${SUI_1_SCHEME.registryStruct}`;

export interface SuiObjectMetadata {
  readonly ownerType: string;
}

export function deploymentConstants({ anchor, packageId }: ListedDeployment): SchemeConstants {
  return {
    ...schemeConstants(),
    registryId: anchor,
    ...(packageId === undefined ? {} : { packageId }),
  };
}

function unsupported(reason: AnchorFailure): AnchorCheck {
  return { status: 'unsupported', reason };
}

function parseRegistryPackageId(type: string): string | null {
  const packageId = type.slice(0, -REGISTRY_TYPE.length);
  return type.endsWith(REGISTRY_TYPE) && /^0x[0-9a-f]{1,64}$/i.test(packageId)
    ? normalizeSuiAddress(packageId)
    : null;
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

  const publish = await reader.getPublishTransaction(packageId);
  if (publish === null) return unsupported('not-deployed');
  const failure = findPublishFailure(publish, {
    packageId: parseSuiAddress(packageId),
    registryId: anchor,
  });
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
