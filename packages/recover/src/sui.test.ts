import { GrpcStatusCode, GrpcTypes } from '@mysten/sui/grpc';
import { TransactionDataBuilder } from '@mysten/sui/transactions';
import { FAMILY_CODES, encodeId } from '@zkpay/core';
import { schemeConstants as evmSchemeConstants } from '@zkpay/family-evm';
import {
  parseSuiAddress,
  patchMoveModuleSelfAddress,
  schemeConstants,
} from '@zkpay/family-sui';
import { buildImmutablePublishTx } from '@zkpay/family-sui/sweep';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECOVER_EXIT_CODES, runRecoverCli } from './index.js';

const TESTNET_CHAIN_ID = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD';
const GRPC_URL = 'https://fullnode.example.test';
const HISTORY_URL = 'https://history.example.test/graphql';
const PUBLIC_GRAPHQL_URL = 'https://graphql.testnet.sui.io/graphql';
const PACKAGE_ID = `0x${'aa'.repeat(32)}`;
const REGISTRY_ID = `0x${'11'.repeat(32)}`;
const SENDER = `0x${'22'.repeat(32)}`;
const OBJECT_DIGEST = '11111111111111111111111111111112';

const SUI_ID = encodeId({
  family: FAMILY_CODES.sui,
  scheme: 1,
  networkRef: new Uint8Array([0x4c, 0x78, 0xad, 0xac]),
  anchor: parseSuiAddress(REGISTRY_ID),
  destination: parseSuiAddress(SENDER),
  nonce: new Uint8Array(16).fill(0x42),
  terms: [],
});
const EVM_ID = encodeId({
  family: FAMILY_CODES.eip155,
  scheme: 1,
  networkRef: new Uint8Array([0x21, 0x05]),
  anchor: evmSchemeConstants().factoryBytes,
  destination: new Uint8Array(20).fill(0x11),
  nonce: new Uint8Array(16).fill(0x42),
  terms: [],
});

let publishBytes: Uint8Array;
let depositModule: Uint8Array;
let graphqlUrls: string[];
let historyStatus: number;
let grpcStatus: number;

async function publishScheme(): Promise<void> {
  const tx = buildImmutablePublishTx(SENDER);
  tx.setGasPrice(1);
  tx.setGasBudget(1);
  tx.setGasPayment([{ objectId: SENDER, version: '1', digest: OBJECT_DIGEST }]);
  publishBytes = await tx.build();
  const moduleBase64 = tx.getData().commands[0]?.Publish?.modules[0] ?? '';
  depositModule = patchMoveModuleSelfAddress(
    Uint8Array.from(Buffer.from(moduleBase64, 'base64')),
    parseSuiAddress(PACKAGE_ID),
  );
}

function grpcObject(objectId: string | undefined): GrpcTypes.Object {
  if (objectId === PACKAGE_ID) {
    return GrpcTypes.Object.create({
      objectId,
      previousTransaction: TransactionDataBuilder.getDigestFromBytes(publishBytes),
      package: { storageId: PACKAGE_ID, modules: [{ name: 'deposit', contents: depositModule }] },
    });
  }
  return GrpcTypes.Object.create({
    objectId: REGISTRY_ID,
    version: 1n,
    digest: OBJECT_DIGEST,
    owner: { kind: GrpcTypes.Owner_OwnerKind.SHARED, version: 1n },
    objectType: `${PACKAGE_ID}::deposit::Registry`,
    contents: {
      value: new Uint8Array([
        ...parseSuiAddress(REGISTRY_ID),
        ...parseSuiAddress(schemeConstants().treasury),
      ]),
    },
  });
}

/** A fullnode that has every object and has pruned every transaction. */
const PRUNED_FULLNODE: Readonly<Record<string, (request: Uint8Array) => Uint8Array>> = {
  GetServiceInfo: () => GrpcTypes.GetServiceInfoResponse.toBinary({ chainId: TESTNET_CHAIN_ID }),
  BatchGetObjects: (request) => {
    const { requests } = GrpcTypes.BatchGetObjectsRequest.fromBinary(request);
    const object = grpcObject(requests[0]?.objectId);
    return GrpcTypes.BatchGetObjectsResponse.toBinary({
      objects: [{ result: { oneofKind: 'object', object } }],
    });
  },
  BatchGetTransactions: () => {
    const error = { code: GrpcStatusCode.NOT_FOUND, message: 'pruned', details: [] };
    return GrpcTypes.BatchGetTransactionsResponse.toBinary({
      transactions: [{ result: { oneofKind: 'error', error } }],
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

async function answerGrpc(url: string, body: Uint8Array): Promise<Response> {
  if (grpcStatus !== 200) return new Response(null, { status: grpcStatus });
  const method = url.split('/').at(-1) ?? '';
  const answer = PRUNED_FULLNODE[method];
  if (answer === undefined) throw new Error(`Unexpected gRPC method ${method}`);
  const request = await new Response(Buffer.from(body)).bytes();
  const payload = answer(request.subarray(GRPC_HEADER_BYTES));
  return new Response(
    Buffer.concat([grpcFrame(0x00, payload), grpcFrame(0x80, Buffer.from('grpc-status: 0\r\n'))]),
    { headers: { 'content-type': 'application/grpc-web+proto' } },
  );
}

function answerGraphql(url: string, body: string): Response {
  graphqlUrls.push(url);
  if (historyStatus !== 200) return new Response(null, { status: historyStatus });
  const { variables } = JSON.parse(body) as { variables: { digest?: string } };
  const hasTransaction =
    variables.digest === TransactionDataBuilder.getDigestFromBytes(publishBytes);
  const transactionBcs = Buffer.from(publishBytes).toString('base64');
  return Response.json({ data: { transaction: hasTransaction ? { transactionBcs } : null } });
}

async function runCli(...argv: string[]) {
  const lines: string[] = [];
  const write = (line: string): void => {
    lines.push(line);
  };
  const { exitCode } = await runRecoverCli(argv, { stdout: write, stderr: write });
  return { exitCode, output: lines.join('\n') };
}

describe('zkpay-recover with a Sui fullnode that has pruned the publish transaction', () => {
  beforeEach(async () => {
    await publishScheme();
    graphqlUrls = [];
    historyStatus = 200;
    grpcStatus = 200;
    vi.stubGlobal(
      'fetch',
      async (url: string | URL, { body }: { readonly body: string | Uint8Array }) =>
        typeof body === 'string'
          ? answerGraphql(String(url), body)
          : await answerGrpc(String(url), body),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('verifies the anchor through the public GraphQL URL of the network', async () => {
    const { exitCode, output } = await runCli('address', SUI_ID, '--rpc', GRPC_URL);

    expect(output).toContain('verified (chain)');
    expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    expect(graphqlUrls).toEqual([PUBLIC_GRAPHQL_URL]);
  });

  it.each([
    ['as two arguments', ['--history-rpc', HISTORY_URL]],
    ['with an equals sign', [`--history-rpc=${HISTORY_URL}`]],
  ])('asks the --history-rpc URL instead when it is given %s', async (_case, option) => {
    const { exitCode } = await runCli('address', SUI_ID, '--rpc', GRPC_URL, ...option);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    expect(graphqlUrls).toEqual([HISTORY_URL]);
  });

  it('refuses to go on and names the transaction and both failures when no endpoint has it', async () => {
    historyStatus = 503;

    const { exitCode, output } = await runCli('address', SUI_ID, '--rpc', GRPC_URL);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(output).toContain(TransactionDataBuilder.getDigestFromBytes(publishBytes));
    expect(output).toContain('pruned');
    expect(output).toContain('HTTP 503 from https://graphql.testnet.sui.io');
    expect(output).toContain('--history-rpc');
    expect(output).toContain('nothing sent');
  });

  it('names the call that failed when --rpc does not serve gRPC', async () => {
    grpcStatus = 404;

    const { exitCode, output } = await runCli('address', SUI_ID, '--rpc', GRPC_URL);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(output).toContain('LedgerService/GetServiceInfo failed with NOT_FOUND');
    expect(graphqlUrls).toEqual([]);
  });

  it('names only --rpc when a GraphQL --rpc fails', async () => {
    historyStatus = 503;

    const { exitCode, output } = await runCli('address', SUI_ID, '--rpc', PUBLIC_GRAPHQL_URL);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(output).toContain('HTTP 503 from https://graphql.testnet.sui.io');
    expect(output).toContain('Check --rpc connectivity');
    expect(output).not.toContain('--history-rpc');
  });

  it.each([
    ['', PUBLIC_GRAPHQL_URL],
    [' with a trailing slash', `${PUBLIC_GRAPHQL_URL}/`],
    [' with a query string', `${PUBLIC_GRAPHQL_URL}?key=x`],
  ])('refuses to sweep over a GraphQL --rpc%s and suggests a gRPC one', async (_case, rpc) => {
    const { exitCode, output } = await runCli('sweep', SUI_ID, '--rpc', rpc);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(output).toContain('--rpc https://fullnode.testnet.sui.io:443');
    expect(graphqlUrls).toEqual([]);
  });

  it('suggests only the public Sui URLs that every command can use', async () => {
    const { exitCode, output } = await runCli('sweep', SUI_ID);

    expect(getPublicRpcs('sui:testnet')).toContain(PUBLIC_GRAPHQL_URL);
    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(output).toContain('--rpc https://fullnode.testnet.sui.io:443');
    expect(output).not.toContain(PUBLIC_GRAPHQL_URL);
  });

  it.each([
    ['another family', EVM_ID, 'https://evm.example.test', [HISTORY_URL], 'Sui payment IDs only'],
    ['a GraphQL --rpc', SUI_ID, PUBLIC_GRAPHQL_URL, [HISTORY_URL], 'needs a Sui gRPC --rpc'],
    ['no value', SUI_ID, GRPC_URL, [], 'requires a Sui GraphQL URL'],
  ])('refuses --history-rpc with %s', async (_case, id, rpc, historyUrl, reason) => {
    const { exitCode, output } = await runCli(
      ...['address', id, '--rpc', rpc, '--history-rpc', ...historyUrl],
    );

    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(output).toContain(reason);
    expect(graphqlUrls).toEqual([]);
  });
});
