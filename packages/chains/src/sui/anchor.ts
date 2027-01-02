import { base64 } from '@scure/base';
import {
  FAMILY_CODES,
  UnsupportedAnchorError,
  type AnchorCheck,
  type AnchorFailure,
  type DecodedId,
  type ListedDeployment,
  type SchemeConstants,
  type VerifiedAnchor,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { bytesEqual } from '@zkpay/core/bytes';
import type { SuiReader } from '../types.js';
import { formatSuiAddress, normalizeSuiAddress } from './address.js';
import { MAX_SUI_REGISTRY_INDEX, deriveSuiRegistryIdRaw, parseSuiRegistryBcs } from './deposit.js';
import { chainIdentifierToNetworkRef } from './network.js';
import { findPublishFailure } from './publish.js';
import { schemeConstants } from './scheme.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const REGISTRY_TYPE = `::${SUI_1_SCHEME.registryModule}::${SUI_1_SCHEME.registryStruct}`;

export interface SuiObjectMetadata {
  readonly ownerType: string;
  readonly bcs?: Uint8Array | string;
}

export function requirePackageId({ constants }: VerifiedAnchor): string {
  const { packageId } = constants;
  if (typeof packageId === 'string') return packageId;
  throw new UnsupportedAnchorError('The anchor does not name its Sui package', 'not-deployed');
}

export function deploymentConstants({ anchor, packageId, rootId }: ListedDeployment): SchemeConstants {
  return {
    ...schemeConstants(),
    registryId: anchor,
    ...(packageId === undefined ? {} : { packageId }),
    ...(rootId === undefined ? {} : { rootId }),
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

function readBcsBytes(bcs: SuiObjectMetadata['bcs']): Uint8Array | null {
  if (bcs instanceof Uint8Array) return bcs;
  if (typeof bcs === 'string') {
    try {
      return base64.decode(bcs);
    } catch {
      return null;
    }
  }
  return null;
}

async function checkOnChain({ fields }: DecodedId, reader: SuiReader): Promise<AnchorCheck> {
  const { networkRef, anchor } = fields;
  if (!bytesEqual(chainIdentifierToNetworkRef(await reader.chainIdentifier()), networkRef)) {
    return unsupported('network-mismatch');
  }
  const registryId = formatSuiAddress(anchor);
  const registry = await reader.getObject(registryId);
  if (registry === null) return unsupported('not-deployed');
  const { ownerType, bcs } = registry.content as SuiObjectMetadata;
  const packageId = parseRegistryPackageId(registry.type ?? '');
  if (packageId === null || ownerType !== 'Shared') return unsupported('anchor-mismatch');

  const rawBcs = readBcsBytes(bcs);
  const parsed = rawBcs === null ? null : parseSuiRegistryBcs(rawBcs);
  if (
    parsed === null ||
    parsed.index >= BigInt(MAX_SUI_REGISTRY_INDEX) ||
    !bytesEqual(parsed.id, anchor) ||
    !bytesEqual(deriveSuiRegistryIdRaw(parsed.root, parsed.index), anchor)
  ) {
    return unsupported('anchor-mismatch');
  }
  const rootId = formatSuiAddress(parsed.root);

  const publish = await reader.getPublishTransaction(packageId);
  if (publish === null) return unsupported('not-deployed');
  const failure = findPublishFailure(publish, { packageId, rootId });
  if (failure !== undefined) return unsupported(failure);

  const verified = issueVerifiedAnchor({
    family: 'sui',
    scheme: 1,
    anchor,
    network: networkRef,
    source: 'chain',
    constants: {
      ...schemeConstants(),
      registryId,
      packageId,
      rootId,
      registryIndex: Number(parsed.index),
    },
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
