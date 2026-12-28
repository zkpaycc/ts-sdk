import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import type { SuiObjectInfo, SuiPackageInfo } from '@zkpay/core';
import { TransportError } from '../errors.js';
import type { SuiObjectMetadata } from './anchor.js';
import type { GraphqlClient } from './graphql.js';
import type { SuiGrpcNode } from './grpc-node.js';
import { readPublishCommands } from './grpc-publish.js';
import { isImmutablePublish } from './publish.js';

const NOT_FOUND: number = GrpcStatusCode.NOT_FOUND;
const { Owner_OwnerKind: OwnerKind } = GrpcTypes;

/** Named as in the GraphQL schema. */
const OWNER_TYPES: Partial<Record<GrpcTypes.Owner_OwnerKind, string>> = {
  [OwnerKind.ADDRESS]: 'AddressOwner',
  [OwnerKind.OBJECT]: 'ObjectOwner',
  [OwnerKind.SHARED]: 'Shared',
  [OwnerKind.IMMUTABLE]: 'Immutable',
  [OwnerKind.CONSENSUS_ADDRESS]: 'ConsensusAddressOwner',
};

/** `null` is the node saying that the object does not exist. */
async function readFields(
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
  const content: SuiObjectMetadata = { ownerType, contents: contents?.value };
  return { objectId, type: objectType, content };
}

export async function readPackage(
  node: SuiGrpcNode,
  history: GraphqlClient | undefined,
  packageId: string,
): Promise<SuiPackageInfo | null> {
  const object = await readFields(node, packageId, [
    'object_id',
    'previous_transaction',
    'package.modules',
    'package.linkage',
  ]);
  if (!object?.package) return null;
  const modules = object.package.modules.map(
    ({ name = '', contents = new Uint8Array() }) => [name, contents] as const,
  );
  const linkage =
    object.package.linkage.length === 0
      ? undefined
      : object.package.linkage.flatMap(({ originalId, upgradedId }) => [
          ...(originalId === undefined ? [] : [originalId]),
          ...(upgradedId === undefined ? [] : [upgradedId]),
        ]);
  const { previousTransaction: digest } = object;
  const commands =
    digest === undefined ? undefined : await readPublishCommands(node, history, digest);
  return {
    packageId,
    modules: Object.fromEntries(modules),
    immutable: isImmutablePublish(commands),
    ...(linkage === undefined ? {} : { linkage }),
  };
}
