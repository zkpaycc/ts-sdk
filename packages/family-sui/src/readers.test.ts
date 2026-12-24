import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import {
  Transaction,
  TransactionDataBuilder,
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
const HISTORY_URL = 'https://history.example.test/graphql';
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

const OBJECT_DIGEST = '11111111111111111111111111111112';

type FailedRead = 'unavailable' | 'http-404';
type RegistryRead = Uint8Array | 'no-contents' | 'not-found' | FailedRead;
type PackageRead = 'found' | 'not-found' | FailedRead;
type PublishRead = Transaction | 'no-digest' | 'not-found' | 'no-commands';
type HistoryRead = Transaction | 'not-found' | 'http-503' | 'unreachable';

let registryRead: RegistryRead;
let packageRead: PackageRead;
let publishRead: PublishRead;
let publishBytes: Uint8Array;
let historyRead: HistoryRead;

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

async function buildTransactionBytes(tx: Transaction): Promise<Uint8Array> {
  tx.setSender(OTHER_ID);
  tx.setGasPrice(1);
  tx.setGasBudget(1);
  tx.setGasPayment([{ objectId: OTHER_ID, version: '1', digest: OBJECT_DIGEST }]);
  return await tx.build();
}

class HttpFailure extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`HTTP ${String(status)}`);
    this.status = status;
  }
}

function failRead(read: FailedRead): never {
  throw read === 'http-404' ? new HttpFailure(404) : new GrpcFailure(GrpcStatusCode.UNAVAILABLE);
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
  if (registryRead === 'unavailable' || registryRead === 'http-404') failRead(registryRead);
  if (registryRead === 'not-found') return null;
  return {
    address: REGISTRY_ID,
    version: 1,
    digest: OBJECT_DIGEST,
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
  if (packageRead === 'unavailable' || packageRead === 'http-404') failRead(packageRead);
  if (packageRead === 'not-found') return null;
  const nodes = [{ name: 'deposit', bytes: Buffer.from(DEPOSIT_MODULE).toString('base64') }];
  return {
    address: PACKAGE_ID,
    asMovePackage: { address: PACKAGE_ID, linkage: [], modules: { nodes } },
    previousTransaction: graphqlPublish(),
  };
}

interface GraphqlRequest {
  readonly body: string;
}

type GraphqlVariables = Readonly<Record<string, string | undefined>>;

async function answerGraphql(
  { body }: GraphqlRequest,
  resolveRoot: (variables: GraphqlVariables) => Json | Promise<Json>,
): Promise<Response> {
  const { query, variables } = JSON.parse(body) as { query: string; variables: GraphqlVariables };
  const tokens = query.slice(query.indexOf('{') + 1).match(/\.{3} on \w+|\([^)]*\)|[{}]|\w+/g);
  try {
    const root = await resolveRoot(variables);
    const data = selectGraphql(root, { selection: parseGraphqlSelection(tokens ?? []) });
    return Response.json({ data });
  } catch (err: unknown) {
    if (err instanceof HttpFailure) return new Response(null, { status: err.status });
    return Response.json({ errors: [{ message: String(err) }] });
  }
}

async function graphqlServer(_url: string, request: GraphqlRequest): Promise<Response> {
  return await answerGraphql(request, ({ id }) => ({
    chainIdentifier: TESTNET_CHAIN_ID,
    object: id === PACKAGE_ID ? graphqlPackage() : graphqlRegistry(),
  }));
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

function grpcStatus(read: 'unavailable' | 'not-found') {
  const code = read === 'not-found' ? GrpcStatusCode.NOT_FOUND : GrpcStatusCode.UNAVAILABLE;
  return { code, message: read, details: [] };
}

function grpcObjectError(read: 'unavailable' | 'not-found'): GrpcTypes.GetObjectResult {
  return GrpcTypes.GetObjectResult.create({
    result: { oneofKind: 'error', error: grpcStatus(read) },
  });
}

function grpcRegistry(mask: ReadMask | undefined): GrpcTypes.GetObjectResult {
  if (registryRead === 'http-404') failRead(registryRead);
  if (registryRead === 'unavailable' || registryRead === 'not-found') {
    return grpcObjectError(registryRead);
  }
  const object = GrpcTypes.Object.create({
    objectId: REGISTRY_ID,
    version: 1n,
    digest: OBJECT_DIGEST,
    owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 1n },
    objectType: REGISTRY_TYPE,
    ...(registryRead === 'no-contents' ? {} : { contents: { value: registryRead } }),
  });
  return GrpcTypes.GetObjectResult.create({
    result: { oneofKind: 'object', object: applyReadMask(GrpcTypes.Object, object, mask) },
  });
}

function grpcPackage(mask: ReadMask | undefined): GrpcTypes.GetObjectResult {
  if (packageRead === 'http-404') failRead(packageRead);
  if (packageRead !== 'found') return grpcObjectError(packageRead);
  const object = GrpcTypes.Object.create({
    objectId: PACKAGE_ID,
    ...(publishRead === 'no-digest'
      ? {}
      : { previousTransaction: TransactionDataBuilder.getDigestFromBytes(publishBytes) }),
    package: {
      storageId: PACKAGE_ID,
      modules: [{ name: 'deposit', contents: DEPOSIT_MODULE }],
    },
  });
  return GrpcTypes.GetObjectResult.create({
    result: { oneofKind: 'object', object: applyReadMask(GrpcTypes.Object, object, mask) },
  });
}

function grpcPublish(mask: ReadMask | undefined): GrpcTypes.GetTransactionResult {
  if (publishRead === 'not-found') {
    return GrpcTypes.GetTransactionResult.create({
      result: { oneofKind: 'error', error: grpcStatus(publishRead) },
    });
  }
  const transaction = GrpcTypes.ExecutedTransaction.create({
    transaction: publishRead === 'no-commands' ? {} : { bcs: { value: publishBytes } },
  });
  return GrpcTypes.GetTransactionResult.create({
    result: {
      oneofKind: 'transaction',
      transaction: applyReadMask(GrpcTypes.ExecutedTransaction, transaction, mask),
    },
  });
}

const GRPC_METHODS: Readonly<Record<string, (request: Uint8Array) => Uint8Array>> = {
  GetServiceInfo: () => GrpcTypes.GetServiceInfoResponse.toBinary({ chainId: TESTNET_CHAIN_ID }),
  BatchGetObjects: (request) => {
    const { requests, readMask } = GrpcTypes.BatchGetObjectsRequest.fromBinary(request);
    const isPackage = requests[0]?.objectId === PACKAGE_ID;
    const result = isPackage ? grpcPackage(readMask) : grpcRegistry(readMask);
    return GrpcTypes.BatchGetObjectsResponse.toBinary({ objects: [result] });
  },
  BatchGetTransactions: (request) => {
    const { readMask } = GrpcTypes.BatchGetTransactionsRequest.fromBinary(request);
    return GrpcTypes.BatchGetTransactionsResponse.toBinary({
      transactions: [grpcPublish(readMask)],
    });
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

async function historyTransaction(digest: string | undefined): Promise<Json | null> {
  if (historyRead === 'http-503') throw new HttpFailure(503);
  if (historyRead === 'not-found' || historyRead === 'unreachable') return null;
  if (digest !== TransactionDataBuilder.getDigestFromBytes(publishBytes)) return null;
  const bytes = await buildTransactionBytes(historyRead);
  return { transactionBcs: Buffer.from(bytes).toString('base64') };
}

async function historyServer(request: GraphqlRequest): Promise<Response> {
  if (historyRead === 'unreachable') throw new TypeError('fetch failed');
  return await answerGraphql(request, async ({ digest }) => ({
    transaction: await historyTransaction(digest),
  }));
}

async function grpcServer(url: string | URL, init: { readonly body: Uint8Array }): Promise<Response> {
  const body = await new Response(Buffer.from(init.body)).bytes();
  const method = String(url).split('/').at(-1) ?? '';
  try {
    return new Response(grpcReply(body.subarray(GRPC_HEADER_BYTES), method), {
      headers: { 'content-type': 'application/grpc-web+proto' },
    });
  } catch (err: unknown) {
    if (!(err instanceof HttpFailure)) throw err;
    return new Response(null, { status: err.status });
  }
}

async function publishWith(tx: Transaction): Promise<void> {
  publishBytes = await buildTransactionBytes(tx);
  publishRead = tx;
}

async function resetChain(): Promise<void> {
  registryRead = REGISTRY_CONTENTS;
  packageRead = 'found';
  await publishWith(buildImmutablePublishTx(OTHER_ID));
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

  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(server));
    await resetChain();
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
    await publishWith(makeImmutable(tx, cap));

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
    ['the endpoint answers HTTP 404', 'http-404'],
  ])('leaves the anchor unchecked when %s', async (_case, read) => {
    registryRead = read;

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toMatchObject({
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

  it.each<[string, FailedRead]>([
    ['fails', 'unavailable'],
    ['gets HTTP 404 from the endpoint', 'http-404'],
  ])('leaves the anchor unchecked when the package read %s', async (_case, read) => {
    packageRead = read;

    await expect(reader.getPackage(PACKAGE_ID)).rejects.toThrow();
    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toMatchObject({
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
        const otherCap = { objectId: OTHER_ID, version: '1', digest: OBJECT_DIGEST };
        return makeImmutable(tx, tx.objectRef(otherCap));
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
    await publishWith(build());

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

    expect(await suiAdapter.checkAnchor(TESTNET_ID, { reader })).toMatchObject({
      status: 'unchecked',
      reason: 'reader-failed',
    });
  });

  it('accepts a destination that is not an object', async () => {
    registryRead = 'not-found';

    expect(
      await suiAdapter.checkDestination(parseSuiAddress(REGISTRY_ID), new Uint8Array(4), reader),
    ).toEqual({ status: 'accepted' });
  });

  it('refuses a destination that is an object', async () => {
    expect(
      await suiAdapter.checkDestination(parseSuiAddress(REGISTRY_ID), new Uint8Array(4), reader),
    ).toEqual({ status: 'refused', code: 'destination_is_object' });
  });

  it.each<[string, FailedRead]>([
    ['fails', 'unavailable'],
    ['gets HTTP 404 from the endpoint', 'http-404'],
  ])('leaves the destination unchecked when the read %s', async (_case, read) => {
    registryRead = read;

    expect(
      await suiAdapter.checkDestination(parseSuiAddress(REGISTRY_ID), new Uint8Array(4), reader),
    ).toEqual({ status: 'unchecked', reason: 'reader-failed' });
  });
});

describe('Sui reader URLs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads over a GraphQL URL that is relative to the page', async () => {
    vi.stubGlobal('location', { href: 'https://shop.example/checkout' });
    const fetchStub = vi.fn(() =>
      Promise.resolve(Response.json({ data: { chainIdentifier: TESTNET_CHAIN_ID } })),
    );
    vi.stubGlobal('fetch', fetchStub);
    await expect(createSuiGraphqlReader('/graphql').chainIdentifier()).resolves.toBe(
      TESTNET_CHAIN_ID,
    );
    expect(fetchStub).toHaveBeenCalledWith('/graphql', expect.anything());
  });

  it.each([
    ['GraphQL', () => createSuiGraphqlReader([ENDPOINT, 'sui.example.test/api-key'])],
    ['gRPC', () => createSuiGrpcReader('sui.example.test/api-key')],
    [
      'history',
      () => createSuiGrpcReader(ENDPOINT, { historyUrl: 'history.example.test/api-key' }),
    ],
  ])('refuses a %s URL that fetch cannot request, without repeating it', (_kind, create) => {
    expect(create).toThrow(
      new RangeError('RPC URL must be an http:// or https:// URL without a username or password'),
    );
  });
});

describe('Sui reads over GraphQL that get no object field', () => {
  let reader: SuiReader;

  beforeEach(() => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ data: {} })));
    reader = createSuiGraphqlReader(ENDPOINT);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not report the object or the package as missing', async () => {
    await expect(reader.getObject(REGISTRY_ID)).rejects.toThrow('no object');
    await expect(reader.getPackage(PACKAGE_ID)).rejects.toThrow('no object');
  });
});

describe('Sui reads over gRPC that get an empty batch', () => {
  let reader: SuiReader;

  beforeEach(() => {
    const emptyBatch = Buffer.concat([
      grpcFrame(0x00, GrpcTypes.BatchGetObjectsResponse.toBinary({ objects: [] })),
      grpcFrame(0x80, Buffer.from('grpc-status: 0\r\n')),
    ]);
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response(emptyBatch, { headers: { 'content-type': 'application/grpc-web+proto' } }),
      ),
    );
    reader = createSuiGrpcReader(ENDPOINT, { network: 'testnet' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not report the object or the package as missing', async () => {
    await expect(reader.getObject(REGISTRY_ID)).rejects.toThrow('returned no object');
    await expect(reader.getPackage(PACKAGE_ID)).rejects.toThrow('returned no object');
  });
});

describe('Sui publish transaction pruned from the gRPC endpoint', () => {
  let historyRequests: number;

  function checkAnchor(historyUrl?: string) {
    const reader = createSuiGrpcReader(ENDPOINT, {
      network: 'testnet',
      ...(historyUrl === undefined ? {} : { historyUrl }),
    });
    return suiAdapter.checkAnchor(TESTNET_ID, { reader });
  }

  beforeEach(async () => {
    await resetChain();
    publishRead = 'not-found';
    historyRead = buildImmutablePublishTx(OTHER_ID);
    historyRequests = 0;
    vi.stubGlobal('fetch', (url: string | URL, init: { readonly body: string | Uint8Array }) => {
      const { body } = init;
      if (typeof body !== 'string') return grpcServer(url, { body });
      expect(url).toBe(HISTORY_URL);
      historyRequests += 1;
      return historyServer({ body });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('verifies the anchor with the transaction from the history endpoint', async () => {
    expect((await checkAnchor(HISTORY_URL)).status).toBe('verified');
  });

  it('refuses the package when the transaction from the history endpoint keeps the UpgradeCap', async () => {
    const { tx, cap } = publishOnly();
    tx.transferObjects([cap], OTHER_ID);
    publishBytes = await buildTransactionBytes(tx);
    historyRead = tx;

    expect(await checkAnchor(HISTORY_URL)).toEqual({
      status: 'unsupported',
      reason: 'not-immutable',
    });
  });

  it('does not ask the history endpoint when the gRPC endpoint has the transaction', async () => {
    await publishWith(buildImmutablePublishTx(OTHER_ID));

    expect((await checkAnchor(HISTORY_URL)).status).toBe('verified');
    expect(historyRequests).toBe(0);
  });

  it.each<[string, string | undefined, () => HistoryRead, string]>([
    ['there is no history endpoint', undefined, () => 'not-found', 'could not be read'],
    ['the history endpoint does not have it', HISTORY_URL, () => 'not-found', 'does not have'],
    ['the history endpoint fails', HISTORY_URL, () => 'http-503', 'HTTP 503'],
    [
      'the history endpoint is unreachable',
      HISTORY_URL,
      () => 'unreachable',
      'No answer from https://history.example.test',
    ],
    [
      'the history endpoint returns another transaction',
      HISTORY_URL,
      () => publishOnly().tx,
      'another transaction',
    ],
  ])('leaves the anchor unchecked and says why when %s', async (_case, url, read, reason) => {
    historyRead = read();

    const check = await checkAnchor(url);

    expect(check).toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
    const { message } = (check as { cause: Error }).cause;
    expect(message).toContain(TransactionDataBuilder.getDigestFromBytes(publishBytes));
    expect(message).toContain(reason);
  });
});
