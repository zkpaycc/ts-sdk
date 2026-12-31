import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import { failRead } from './fake-graphql.js';
import { OBJECT_DIGEST, type FakeSuiChain } from './fake-chain.js';
import { PACKAGE_ID } from './payment.js';

const HEADER_LENGTH = 5;
const DATA_FRAME = 0x00;
const TRAILER_FRAME = 0x80;
const SMALLEST_FIRST = 1;

type Json = Readonly<Record<string, unknown>>;

interface Codec<Message> {
  toJson(message: Message): unknown;
  fromJson(json: never): Message;
}

interface ReadMask {
  readonly paths: readonly string[];
}

function applyReadMask<Message>(
  codec: Codec<Message>,
  message: Message,
  mask: ReadMask | undefined,
): Message {
  const source = codec.toJson(message) as Json;
  const picked: Record<string, unknown> = {};
  for (const path of mask?.paths ?? []) {
    const keys = path.split('.').map((key) => key.replace(/_./g, (m) => m.charAt(1).toUpperCase()));
    const leaf = keys.pop() ?? '';
    let from: Json | undefined = source;
    for (const key of keys) from = from?.[key] as Json | undefined;
    if (from?.[leaf] === undefined) continue;
    let to = picked;
    for (const key of keys) to = (to[key] ??= {}) as Record<string, unknown>;
    to[leaf] = from[leaf];
  }
  return codec.fromJson(picked as never);
}

function objectError(code: GrpcStatusCode): GrpcTypes.GetObjectResult {
  const error = { code, message: GrpcStatusCode[code], details: [] };
  return GrpcTypes.GetObjectResult.create({ result: { oneofKind: 'error', error } });
}

function toObject(object: GrpcTypes.Object, mask?: ReadMask): GrpcTypes.GetObjectResult {
  return GrpcTypes.GetObjectResult.create({
    result: { oneofKind: 'object', object: applyReadMask(GrpcTypes.Object, object, mask) },
  });
}

function toFailure(failure: 'unavailable' | 'HTTP 404'): GrpcTypes.GetObjectResult {
  if (failure === 'HTTP 404') failRead(failure);
  return objectError(GrpcStatusCode.UNAVAILABLE);
}

function readRegistry({ registry }: FakeSuiChain, objectId: string, mask?: ReadMask) {
  if (registry === null) return objectError(GrpcStatusCode.NOT_FOUND);
  if (typeof registry === 'string') return toFailure(registry);
  const { type, owner, contents } = registry;
  const kinds = GrpcTypes.Owner_OwnerKind;
  const object = GrpcTypes.Object.create({
    objectId,
    version: 1n,
    digest: OBJECT_DIGEST,
    owner:
      owner === 'Shared' ? { kind: kinds.SHARED, version: 1n } : { kind: kinds.ADDRESS, address: objectId },
    objectType: type,
    ...(contents === null ? {} : { contents: { value: contents } }),
  });
  return toObject(object, mask);
}

function readPackage(chain: FakeSuiChain, mask?: ReadMask) {
  if (chain.packageRead === null) return objectError(GrpcStatusCode.NOT_FOUND);
  if (chain.packageRead !== undefined) return toFailure(chain.packageRead);
  const modules = Object.entries(chain.modules).map(([name, contents]) => ({ name, contents }));
  const linkage = chain.linkage.map((id) => ({
    originalId: id,
    upgradedId: id,
    upgradedVersion: 1n,
  }));
  const object = GrpcTypes.Object.create({
    objectId: PACKAGE_ID,
    ...(chain.publishDigest === undefined ? {} : { previousTransaction: chain.publishDigest }),
    package: { storageId: PACKAGE_ID, modules, linkage },
  });
  return toObject(object, mask);
}

function readPublish({ publish }: FakeSuiChain, mask?: ReadMask): GrpcTypes.GetTransactionResult {
  if (publish === 'pruned') {
    const error = { code: GrpcStatusCode.NOT_FOUND, message: 'not found', details: [] };
    return GrpcTypes.GetTransactionResult.create({ result: { oneofKind: 'error', error } });
  }
  const transaction = GrpcTypes.ExecutedTransaction.create({
    transaction: publish === 'genesis' ? {} : { bcs: { value: publish } },
  });
  return GrpcTypes.GetTransactionResult.create({
    result: {
      oneofKind: 'transaction',
      transaction: applyReadMask(GrpcTypes.ExecutedTransaction, transaction, mask),
    },
  });
}

function readBalance({ coinBalance, addressBalance }: FakeSuiChain, coinType: string | undefined) {
  return GrpcTypes.GetBalanceResponse.create({
    balance: {
      ...(coinType === undefined ? {} : { coinType }),
      balance: coinBalance + addressBalance,
      ...(coinBalance === 0n ? {} : { coinBalance }),
      ...(addressBalance === 0n ? {} : { addressBalance }),
    },
  });
}

function listCoins({ coins }: FakeSuiChain, request: GrpcTypes.ListOwnedObjectsRequest) {
  const start = Number(new TextDecoder().decode(request.pageToken) || 0);
  const end = start + (request.pageSize ?? 50);
  const objects = coins
    .toSorted((a, b) => (a.balance < b.balance ? SMALLEST_FIRST : -SMALLEST_FIRST))
    .slice(start, end)
    .map(({ coinObjectId, version, digest, balance, owner = 'AddressOwner' }) =>
      GrpcTypes.Object.create({
        objectId: coinObjectId,
        version: BigInt(version),
        digest,
        balance,
        owner:
          owner === 'ConsensusAddressOwner'
            ? {
                kind: GrpcTypes.Owner_OwnerKind.CONSENSUS_ADDRESS,
                address: request.owner ?? '',
                version: BigInt(version),
              }
            : { kind: GrpcTypes.Owner_OwnerKind.ADDRESS, address: request.owner ?? '' },
        objectType: request.objectType ?? '',
      }),
    );
  return GrpcTypes.ListOwnedObjectsResponse.create({
    objects,
    ...(end < coins.length ? { nextPageToken: new TextEncoder().encode(String(end)) } : {}),
  });
}

type Method = (chain: FakeSuiChain, request: Uint8Array) => Uint8Array;

const METHODS: Readonly<Record<string, Method>> = {
  GetServiceInfo: ({ chainIdentifier }) =>
    GrpcTypes.GetServiceInfoResponse.toBinary({ chainId: chainIdentifier }),
  BatchGetObjects: (chain, request) => {
    const { requests, readMask } = GrpcTypes.BatchGetObjectsRequest.fromBinary(request);
    const objects = requests.map(({ objectId = '' }) =>
      objectId === PACKAGE_ID
        ? readPackage(chain, readMask)
        : readRegistry(chain, objectId, readMask),
    );
    return GrpcTypes.BatchGetObjectsResponse.toBinary({ objects });
  },
  BatchGetTransactions: (chain, request) => {
    const { readMask } = GrpcTypes.BatchGetTransactionsRequest.fromBinary(request);
    return GrpcTypes.BatchGetTransactionsResponse.toBinary({
      transactions: [readPublish(chain, readMask)],
    });
  },
  GetBalance: (chain, request) => {
    const { coinType } = GrpcTypes.GetBalanceRequest.fromBinary(request);
    return GrpcTypes.GetBalanceResponse.toBinary(readBalance(chain, coinType));
  },
  ListOwnedObjects: (chain, request) =>
    GrpcTypes.ListOwnedObjectsResponse.toBinary(
      listCoins(chain, GrpcTypes.ListOwnedObjectsRequest.fromBinary(request)),
    ),
};

function toFrame(kind: number, payload: Uint8Array): Buffer {
  const header = Buffer.alloc(HEADER_LENGTH);
  header.writeUInt8(kind, 0);
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

export function encodeGrpcAnswer(message: Uint8Array): Buffer {
  return Buffer.concat([
    toFrame(DATA_FRAME, message),
    toFrame(TRAILER_FRAME, Buffer.from('grpc-status: 0\r\n')),
  ]);
}

export function encodeGrpcError(code: GrpcStatusCode, message: string): Buffer {
  const trailer = `grpc-status: ${String(code)}\r\ngrpc-message: ${message}\r\n`;
  return toFrame(TRAILER_FRAME, Buffer.from(trailer));
}

export function answerGrpc(chain: FakeSuiChain, method: string, body: Buffer): Buffer {
  const answer = METHODS[method];
  if (answer === undefined) return encodeGrpcError(GrpcStatusCode.UNIMPLEMENTED, method);
  return encodeGrpcAnswer(answer(chain, body.subarray(HEADER_LENGTH)));
}

