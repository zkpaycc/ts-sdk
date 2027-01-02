import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import type { SuiObjectInfo } from '@zkpay/core';
import { TransportError } from '../errors.js';
import type { SuiObjectMetadata } from './anchor.js';
import type { SuiGrpcNode } from './grpc-node.js';

const NOT_FOUND: number = GrpcStatusCode.NOT_FOUND;
const { Owner_OwnerKind: OwnerKind } = GrpcTypes;

const OWNER_TYPES: Partial<Record<GrpcTypes.Owner_OwnerKind, string>> = {
  [OwnerKind.ADDRESS]: 'AddressOwner',
  [OwnerKind.OBJECT]: 'ObjectOwner',
  [OwnerKind.SHARED]: 'Shared',
  [OwnerKind.IMMUTABLE]: 'Immutable',
  [OwnerKind.CONSENSUS_ADDRESS]: 'ConsensusAddressOwner',
};

export async function readFields(
  { origin, call }: SuiGrpcNode,
  objectId: string,
  paths: string[],
): Promise<GrpcTypes.Object | null> {
  const { response } = await call(({ ledgerService }) =>
    ledgerService.batchGetObjects({ requests: [{ objectId }], readMask: { paths } }),
  );
  const result = response.objects[0]?.result;
  if (result?.oneofKind === 'object') return result.object;
  const error = result?.oneofKind === 'error' ? result.error : undefined;
  if (error?.code === NOT_FOUND) return null;
  throw new TransportError(`Incomplete answer from ${origin}: ${error?.message ?? 'no object'}`);
}

export async function readObject(
  node: SuiGrpcNode,
  objectId: string,
): Promise<SuiObjectInfo | null> {
  const object = await readFields(node, objectId, ['object_id', 'owner', 'object_type', 'contents']);
  if (object === null) return null;
  const { owner, objectType, contents } = object;
  const ownerType = owner?.kind === undefined ? undefined : OWNER_TYPES[owner.kind];
  if (ownerType === undefined || objectType === undefined) {
    throw new TransportError(`Incomplete answer from ${node.origin}: no owner or no type`);
  }
  const content: SuiObjectMetadata = {
    ownerType,
    ...(contents?.value !== undefined ? { bcs: contents.value } : {}),
  };
  return { objectId, type: objectType, content };
}
