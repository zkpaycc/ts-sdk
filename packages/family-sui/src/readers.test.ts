import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import {
  Transaction,
  type TransactionArgument,
  type TransactionObjectArgument,
} from '@mysten/sui/transactions';
import { FAMILY_CODES, decodeId, encodeId, type SuiReader } from '@zkpay/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeBase64Bytes, hexToBytes } from './crypto.js';
import { createSuiGrpcReader } from './grpc.js';
import {
  createSuiGraphqlReader,
  normalizeSuiAddress,
  parseSuiAddress,
  patchMoveModuleSelfAddress,
  schemeConstants,
  suiAdapter,
} from './index.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';
import { buildImmutablePublishTx } from './sweep.js';

const ENDPOINT = 'https://sui.example.test';
const TESTNET_CHAIN_ID = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD';
const PACKAGE_ID = `0x${'aa'.repeat(32)}`;
const REGISTRY_ID = `0x${'11'.repeat(32)}`;
const OTHER_ID = `0x${'22'.repeat(32)}`;
const REGISTRY_TYPE = `${PACKAGE_ID}::deposit::Registry`;
const REGISTRY_CONTENTS = hexToBytes(
  `${REGISTRY_ID.slice(2)}${schemeConstants().treasury.slice(2)}`,
);
const DEPOSIT_MODULE = patchMoveModuleSelfAddress(
  decodeBase64Bytes(SUI_1_SCHEME.modulesBase64[0] ?? ''),
  parseSuiAddress(PACKAGE_ID),
);
const TESTNET_ID = decodeId(
  encodeId({
    family: FAMILY_CODES.sui,
    scheme: 1,
    networkRef: hexToBytes('4c78adac'),
    anchor: parseSuiAddress(REGISTRY_ID),
    destination: parseSuiAddress('0xd'),
    nonce: new Uint8Array(16).fill(0x42),
    terms: [],
  }),
);

const PUBLISH_DIGEST = '11111111111111111111111111111112';

type RegistryRead = Uint8Array | 'no-contents' | 'not-found' | 'unavailable';
type PackageRead = 'found' | 'not-found' | 'unavailable';
type PublishRead = Transaction | 'no-digest' | 'not-found' | 'no-commands';

let registryRead: RegistryRead;
let packageRead: PackageRead;
let publishRead: PublishRead;

type Command = ReturnType<Transaction['getData']>['commands'][number];

/** Command index, then the index within its result when the argument names one. */
function resultPath(argument: TransactionArgument): readonly [number, number?] | undefined {
  if (typeof argument === 'function') throw new Error('Expected a resolved argument');
  if ('Result' in argument) return [argument.Result];
  return 'NestedResult' in argument ? argument.NestedResult : undefined;
}

function publishOnly(): { readonly tx: Transaction; readonly cap: TransactionObjectArgument } {
  const tx = new Transaction();
  const cap = tx.publish({
    modules: [...SUI_1_SCHEME.modulesBase64],
    dependencies: [...SUI_1_SCHEME.dependencies],
  });
  return { tx, cap };
}

function makeImmutable(tx: Transaction, cap: TransactionObjectArgument): Transaction {
  tx.moveCall({ target: '0x2::package::make_immutable', arguments: [cap] });
  return tx;
}

interface GraphqlField {
  readonly name: string;
  first?: number;
  selection: readonly GraphqlField[];
}

function parseGraphqlSelection(tokens: string[]): readonly GraphqlField[] {
  const fields: GraphqlField[] = [];
  for (let token = tokens.shift(); token !== undefined && token !== '}'; token = tokens.shift()) {
    const field = fields.at(-1);
    if (token === '{' && field !== undefined) {
      field.selection = parseGraphqlSelection(tokens);
    } else if (token.startsWith('(') && field !== undefined) {
      const first = /first: (\d+)/.exec(token)?.[1];
      if (first !== undefined) field.first = Number(first);
    } else {
      fields.push({ name: token, selection: [] });
    }
  }
  return fields;
}

type Json = Readonly<Record<string, unknown>>;

/** Returns only the requested fields and page, and throws for a field the schema does not have. */
function selectGraphql(value: unknown, { selection, first }: Omit<GraphqlField, 'name'>): unknown {
  if (value === null || selection.length === 0) return value;
  if (Array.isArray(value)) return value.map((item) => selectGraphql(item, { selection }));
  let source = value as Json;
  if (first !== undefined) {
    const nodes = source['nodes'] as readonly unknown[];
    source = { nodes: nodes.slice(0, first), pageInfo: { hasNextPage: nodes.length > first } };
  }
  const out: Record<string, unknown> = {};
  for (const field of selection) {
    if (field.name.startsWith('... on ')) {
      if (field.name.endsWith(` ${String(source['__typename'])}`)) {
        Object.assign(out, selectGraphql(source, { selection: field.selection }));
      }
    } else if (field.name in source) {
      out[field.name] = selectGraphql(source[field.name], field);
    } else {
      throw new Error(`Unknown field ${field.name}`);
    }
  }
  return out;
}

function graphqlRegistry(): Json | null {
  if (registryRead === 'unavailable') throw new Error('unavailable');
  if (registryRead === 'not-found') return null;
  return {
    address: REGISTRY_ID,
    version: 1,
    digest: PUBLISH_DIGEST,
    owner: { __typename: 'Shared' },
    asMoveObject: {
      contents: {
        type: { repr: REGISTRY_TYPE },
        bcs: registryRead === 'no-contents' ? null : Buffer.from(registryRead).toString('base64'),
        json: {},
      },
    },
  };
}

function graphqlCommand(command: Command): Json {
  if (command.MoveCall === undefined) return { __typename: `${command.$kind}Command` };
  const { package: packageId, module, function: name, arguments: args } = command.MoveCall;
  return {
    __typename: 'MoveCallCommand',
    function: { fullyQualifiedName: `${normalizeSuiAddress(packageId)}::${module}::${name}` },
    arguments: args.map((argument) => {
      const path = resultPath(argument);
      if (path === undefined) return { __typename: 'Input', ix: 0 };
      return { __typename: 'TxResult', cmd: path[0], ix: path[1] ?? null };
    }),
  };
}

function graphqlPublish(): Json | null {
  if (publishRead === 'no-digest') return null;
  if (publishRead === 'not-found') return { kind: null };
  if (publishRead === 'no-commands') return { kind: { __typename: 'GenesisTransaction' } };
  const nodes = publishRead.getData().commands.map(graphqlCommand);
  return { kind: { __typename: 'ProgrammableTransaction', commands: { nodes } } };
}

function graphqlPackage(): Json | null {
  if (packageRead === 'unavailable') throw new Error('unavailable');
  if (packageRead === 'not-found') return null;
  const nodes = [{ name: 'deposit', bytes: Buffer.from(DEPOSIT_MODULE).toString('base64') }];
  return {
    address: PACKAGE_ID,
    asMovePackage: { address: PACKAGE_ID, linkage: [], modules: { nodes } },
    previousTransaction: graphqlPublish(),
  };
}

function graphqlServer(_url: string, init: { readonly body: string }): Promise<Response> {
  const { query, variables } = JSON.parse(init.body) as {
    query: string;
    variables: { id?: string };
  };
  const tokens = query.slice(query.indexOf('{') + 1).match(/\.{3} on \w+|\([^)]*\)|[{}]|\w+/g);
  try {
    const root = {
      chainIdentifier: TESTNET_CHAIN_ID,
      object: variables.id === PACKAGE_ID ? graphqlPackage() : graphqlRegistry(),
    };
    const data = selectGraphql(root, { selection: parseGraphqlSelection(tokens ?? []) });
    return Promise.resolve(Response.json({ data }));
  } catch (err: unknown) {
    return Promise.resolve(Response.json({ errors: [{ message: String(err) }] }));
  }
}

interface ReadMask {
  readonly paths: readonly string[];
}

interface JsonCodec<T> {
  toJson(message: T): unknown;
  fromJson(json: never): T;
}

/** Returns only the fields the read mask names. */
function applyReadMask<T>(
  codec: JsonCodec<T>,
  message: T,
  mask: ReadMask | undefined,
): T {
  const source = codec.toJson(message) as Json;
  const out: Record<string, unknown> = {};
  for (const path of mask?.paths ?? []) {
    const keys = path.split('.').map((key) => key.replace(/_./g, (m) => m.charAt(1).toUpperCase()));
    const leaf = keys.pop() ?? '';
    let from: Json | undefined = source;
    for (const key of keys) from = from?.[key] as Json | undefined;
    if (from?.[leaf] === undefined) continue;
    let to = out;
    for (const key of keys) to = (to[key] ??= {}) as Record<string, unknown>;
    to[leaf] = from[leaf];
  }
  return codec.fromJson(out as never);
}

class GrpcFailure extends Error {
  readonly code: GrpcStatusCode;

  constructor(code: GrpcStatusCode) {
    super(GrpcStatusCode[code]);
    this.code = code;
  }
}

function grpcRegistry(mask: ReadMask | undefined): GrpcTypes.GetObjectResult {
  if (registryRead === 'unavailable' || registryRead === 'not-found') {
    const code =
      registryRead === 'not-found' ? GrpcStatusCode.NOT_FOUND : GrpcStatusCode.UNAVAILABLE;
    return GrpcTypes.GetObjectResult.create({
      result: { oneofKind: 'error', error: { code, message: registryRead, details: [] } },
    });
  }
  const object = GrpcTypes.Object.create({
    objectId: REGISTRY_ID,
    version: 1n,
    digest: PUBLISH_DIGEST,
    owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 1n },
    objectType: REGISTRY_TYPE,
    ...(registryRead === 'no-contents' ? {} : { contents: { value: registryRead } }),
  });
  return GrpcTypes.GetObjectResult.create({
    result: { oneofKind: 'object', object: applyReadMask(GrpcTypes.Object, object, mask) },
  });
}

function grpcPackage(mask: ReadMask | undefined): GrpcTypes.Object {
  if (packageRead === 'not-found') throw new GrpcFailure(GrpcStatusCode.NOT_FOUND);
  if (packageRead === 'unavailable') throw new GrpcFailure(GrpcStatusCode.UNAVAILABLE);
  const object = GrpcTypes.Object.create({
    objectId: PACKAGE_ID,
    ...(publishRead === 'no-digest' ? {} : { previousTransaction: PUBLISH_DIGEST }),
    package: {
      storageId: PACKAGE_ID,
      modules: [{ name: 'deposit', contents: DEPOSIT_MODULE }],
    },
  });
  return applyReadMask(GrpcTypes.Object, object, mask);
}

function grpcCommand(command: Command): GrpcTypes.Command {
  const { RESULT, INPUT } = GrpcTypes.Argument_ArgumentKind;
  if (command.MoveCall !== undefined) {
    const { package: packageId, module, function: name, arguments: args } = command.MoveCall;
    const moveCall = GrpcTypes.MoveCall.create({
      package: normalizeSuiAddress(packageId),
      module,
      function: name,
      arguments: args.map((argument) => {
        const path = resultPath(argument);
        if (path === undefined) return { kind: INPUT, input: 0 };
        const [result, subresult] = path;
        return { kind: RESULT, result, ...(subresult === undefined ? {} : { subresult }) };
      }),
    });
    return { command: { oneofKind: 'moveCall', moveCall } };
  }
  if (command.Publish !== undefined) {
    return { command: { oneofKind: 'publish', publish: GrpcTypes.Publish.create({}) } };
  }
  const transferObjects = GrpcTypes.TransferObjects.create({
    objects: [{ kind: RESULT, result: 0 }],
    address: { kind: INPUT, input: 0 },
  });
  return { command: { oneofKind: 'transferObjects', transferObjects } };
}

function grpcPublish(mask: ReadMask | undefined): GrpcTypes.ExecutedTransaction {
  if (typeof publishRead === 'string' && publishRead !== 'no-commands') {
    throw new GrpcFailure(GrpcStatusCode.NOT_FOUND);
  }
  const kind: GrpcTypes.TransactionKind | undefined =
    publishRead === 'no-commands'
      ? undefined
      : {
          kind: GrpcTypes.TransactionKind_Kind.PROGRAMMABLE_TRANSACTION,
          data: {
            oneofKind: 'programmableTransaction',
            programmableTransaction: {
              inputs: [
                GrpcTypes.Input.create({
                  kind: GrpcTypes.Input_InputKind.PURE,
                  pure: new Uint8Array(32),
                }),
              ],
              commands: publishRead.getData().commands.map(grpcCommand),
            },
          },
        };
  const transaction = GrpcTypes.ExecutedTransaction.create({
    digest: PUBLISH_DIGEST,
    transaction: {
      digest: PUBLISH_DIGEST,
      sender: OTHER_ID,
      gasPayment: { owner: OTHER_ID, price: 1n, budget: 1n, objects: [] },
      ...(kind === undefined ? {} : { kind }),
    },
    effects: { status: { success: true } },
  });
  return applyReadMask(GrpcTypes.ExecutedTransaction, transaction, mask);
}

const GRPC_METHODS: Readonly<Record<string, (request: Uint8Array) => Uint8Array>> = {
  GetServiceInfo: () => GrpcTypes.GetServiceInfoResponse.toBinary({ chainId: TESTNET_CHAIN_ID }),
  BatchGetObjects: (request) => {
    const { readMask } = GrpcTypes.BatchGetObjectsRequest.fromBinary(request);
    return GrpcTypes.BatchGetObjectsResponse.toBinary({ objects: [grpcRegistry(readMask)] });
  },
  GetObject: (request) => {
    const { readMask } = GrpcTypes.GetObjectRequest.fromBinary(request);
    return GrpcTypes.GetObjectResponse.toBinary({ object: grpcPackage(readMask) });
  },
  GetTransaction: (request) => {
    const { readMask } = GrpcTypes.GetTransactionRequest.fromBinary(request);
    return GrpcTypes.GetTransactionResponse.toBinary({ transaction: grpcPublish(readMask) });
  },
};

const GRPC_HEADER_BYTES = 5;

function grpcFrame(flag: number, payload: Uint8Array): Buffer {
  const header = Buffer.alloc(GRPC_HEADER_BYTES);
  header.writeUInt8(flag, 0);
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

function grpcReply(request: Uint8Array, method: string): Buffer {
  const answer = GRPC_METHODS[method];
  if (answer === undefined) throw new Error(`Unexpected gRPC method ${method}`);
  try {
    return Buffer.concat([
      grpcFrame(0x00, answer(request)),
      grpcFrame(0x80, Buffer.from('grpc-status: 0\r\n')),
    ]);
  } catch (err: unknown) {
    if (!(err instanceof GrpcFailure)) throw err;
    return grpcFrame(0x80, Buffer.from(`grpc-status: ${String(err.code)}\r\n`));
  }
}

async function grpcServer(url: string | URL, init: { readonly body: Uint8Array }): Promise<Response> {
  const body = await new Response(Buffer.from(init.body)).bytes();
  const method = String(url).split('/').at(-1) ?? '';
  return new Response(grpcReply(body.subarray(GRPC_HEADER_BYTES), method), {
    headers: { 'content-type': 'application/grpc-web+proto' },
  });
}

describe.each([
  { transport: 'GraphQL', server: graphqlServer, createReader: () => createSuiGraphqlReader(ENDPOINT) },
  {
    transport: 'gRPC',
    server: grpcServer,
    createReader: () => createSuiGrpcReader(ENDPOINT, { network: 'testnet' }),
  },
])('Sui reads over $transport', ({ server, createReader }) => {
  let reader: SuiReader;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(server));
    registryRead = REGISTRY_CONTENTS;
    packageRead = 'found';
    publishRead = buildImmutablePublishTx(OTHER_ID);
    reader = createReader();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the id and treasury as the raw Move contents', async () => {
    const registry = await reader.getObject(REGISTRY_ID);

    expect(registry).toMatchObject({ objectId: REGISTRY_ID, type: REGISTRY_TYPE });
    const { contents } = registry?.content as { contents: Uint8Array };
    expect(Buffer.from(contents).toString('hex')).toBe(
      Buffer.from(REGISTRY_CONTENTS).toString('hex'),
    );
  });

  it('verifies the anchor when the treasury is the scheme treasury', async () => {
    expect((await suiAdapter.checkAnchor(TESTNET_ID, { reader })).status).toBe('verified');
  });

  it('verifies the anchor when make_immutable takes the whole publish result', async () => {
    const { tx, cap } = publishOnly();
    publishRead = makeImmutable(tx, cap);

    expect((await suiAdapter.checkAnchor(TESTNET_ID, { reader })).status).toBe('verified');
  });

  it('refuses a Registry with another treasury', async () => {
    registryRead = REGISTRY_CONTENTS.with(63, (REGISTRY_CONTENTS[63] ?? 0) ^ 0x01);

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unsupported',
      reason: 'anchor-mismatch',
    });
  });

  it.each<[string, RegistryRead]>([
    ['the response has no contents', 'no-contents'],
    ['the contents are empty', new Uint8Array()],
    ['the contents have only the id', REGISTRY_CONTENTS.slice(0, 32)],
    ['the contents are one byte short', REGISTRY_CONTENTS.slice(0, 63)],
    ['the contents are one byte long', new Uint8Array([...REGISTRY_CONTENTS, 0])],
    [
      'the contents are for another object',
      new Uint8Array([...parseSuiAddress(OTHER_ID), ...REGISTRY_CONTENTS.slice(32)]),
    ],
    ['the read fails', 'unavailable'],
  ])('leaves the anchor unchecked when %s', async (_case, read) => {
    registryRead = read;

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unchecked',
      reason: 'reader-failed',
    });
  });

  it('reports a Registry that does not exist as not deployed', async () => {
    registryRead = 'not-found';

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unsupported',
      reason: 'not-deployed',
    });
  });

  it('reports a package that does not exist as not deployed', async () => {
    packageRead = 'not-found';

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unsupported',
      reason: 'not-deployed',
    });
  });

  it('leaves the anchor unchecked when the package read fails', async () => {
    packageRead = 'unavailable';

    await expect(reader.getPackage(PACKAGE_ID)).rejects.toThrow();
    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unchecked',
      reason: 'reader-failed',
    });
  });

  it.each<[string, () => Transaction]>([
    ['only publishes', () => publishOnly().tx],
    [
      'transfers the UpgradeCap',
      () => {
        const { tx, cap } = publishOnly();
        tx.transferObjects([cap], OTHER_ID);
        return tx;
      },
    ],
    [
      'passes another UpgradeCap to make_immutable',
      () => {
        const { tx } = publishOnly();
        return makeImmutable(tx, tx.object(OTHER_ID));
      },
    ],
    [
      'calls make_immutable of another package',
      () => {
        const { tx, cap } = publishOnly();
        tx.moveCall({ target: `${OTHER_ID}::package::make_immutable`, arguments: [cap] });
        return tx;
      },
    ],
    [
      'calls another function of the package module',
      () => {
        const { tx, cap } = publishOnly();
        tx.moveCall({ target: '0x2::package::only_dep_upgrades', arguments: [cap] });
        return tx;
      },
    ],
    [
      'has a command after make_immutable',
      () => {
        const { tx, cap } = publishOnly();
        makeImmutable(tx, cap).publish({ modules: [], dependencies: [] });
        return tx;
      },
    ],
    [
      'does not start with the publish',
      () => {
        const tx = new Transaction();
        return makeImmutable(tx, tx.moveCall({ target: `${OTHER_ID}::deposit::cap` }));
      },
    ],
  ])('refuses the package when its publish transaction %s', async (_case, build) => {
    publishRead = build();

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unsupported',
      reason: 'not-immutable',
    });
  });

  it.each<[string, PublishRead]>([
    ['is not named by the package', 'no-digest'],
    ['is not found', 'not-found'],
    ['comes without its commands', 'no-commands'],
  ])('leaves the anchor unchecked when the publish transaction %s', async (_case, read) => {
    publishRead = read;

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toEqual({
      status: 'unchecked',
      reason: 'reader-failed',
    });
  });

  it('leaves the destination unchecked when the read fails', async () => {
    registryRead = 'unavailable';

    expect(
      await suiAdapter.checkDestination(parseSuiAddress(REGISTRY_ID), new Uint8Array(4), reader),
    ).toEqual({ status: 'unchecked', reason: 'reader-failed' });
  });
});
