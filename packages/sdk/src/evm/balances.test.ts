import { encodeFunctionResult, multicall3Abi, numberToHex, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEvmPayment, nativeAsset, tokenAsset } from '../../test/evm/payment.js';
import {
  startJsonRpcServer,
  type JsonRpcReply,
  type JsonRpcServer,
} from '../../test/json-rpc-server.js';
import { readBalances } from './balances.js';
import { createEip155Reader } from './reader.js';

const COIN = nativeAsset();
const TOKEN = tokenAsset('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
const { deposit } = await makeEvmPayment();

function word(value: bigint): Hex {
  return numberToHex(value, { size: 32 });
}

function aggregate3Answer(results: readonly { success: boolean; returnData: Hex }[]): Hex {
  return encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: results });
}

describe('readBalances', () => {
  let server: JsonRpcServer;
  let answers: Record<string, JsonRpcReply>;

  beforeEach(async () => {
    answers = { eth_getCode: { result: '0x6000' } };
    server = await startJsonRpcServer(({ method }) => answers[method] ?? { status: 500 });
  });
  afterEach(() => {
    server.close();
  });

  function read(assets = [COIN, TOKEN]) {
    return readBalances(deposit, assets, createEip155Reader(server.url));
  }

  it('reads several assets with one call to Multicall3', async () => {
    const results = [500n, 25n].map((value) => ({ success: true, returnData: word(value) }));
    answers['eth_call'] = { result: aggregate3Answer(results) };

    await expect(read()).resolves.toEqual([
      { asset: COIN, amount: 500n },
      { asset: TOKEN, amount: 25n },
    ]);
    expect(server.calls.map(({ method }) => method)).toEqual(['eth_getCode', 'eth_call']);
  });

  it('reads them one by one on a chain without Multicall3', async () => {
    answers = {
      eth_getCode: { result: '0x' },
      eth_getBalance: { result: '0x2a' },
      eth_call: { result: word(777n) },
    };
    await expect(read()).resolves.toEqual([
      { asset: COIN, amount: 42n },
      { asset: TOKEN, amount: 777n },
    ]);
  });

  it('looks for Multicall3 only once', async () => {
    const reader = createEip155Reader(server.url);
    answers['eth_call'] = {
      result: aggregate3Answer([COIN, TOKEN].map(() => ({ success: true, returnData: word(1n) }))),
    };
    await readBalances(deposit, [COIN, TOKEN], reader);
    await readBalances(deposit, [COIN, TOKEN], reader);
    expect(server.calls.filter(({ method }) => method === 'eth_getCode')).toHaveLength(1);
  });

  it('looks for Multicall3 again after a failed look', async () => {
    const reader = createEip155Reader(server.url);
    answers = { eth_getCode: { status: 503 } };
    await expect(readBalances(deposit, [COIN, TOKEN], reader)).rejects.toThrow('HTTP 503');

    answers = {
      eth_getCode: { result: '0x' },
      eth_getBalance: { result: '0x1' },
      eth_call: { result: word(2n) },
    };
    await expect(readBalances(deposit, [COIN, TOKEN], reader)).resolves.toHaveLength(2);
  });

  it('throws when the node cannot answer, instead of reporting an empty deposit', async () => {
    answers['eth_call'] = { error: { code: -32_000, message: 'header not found' } };
    await expect(read([TOKEN])).rejects.toThrow('header not found');
  });

  it.each([
    ['failed with an error as long as a balance', { success: false, returnData: word(7n) }],
    ['answered nothing', { success: true, returnData: '0x' as const }],
  ])('throws when one of the calls in Multicall3 %s', async (_case, token) => {
    const results = [{ success: true, returnData: word(500n) }, token];
    answers['eth_call'] = { result: aggregate3Answer(results) };
    await expect(read()).rejects.toThrow(`${TOKEN.caip19} did not answer with a balance`);
  });

  it('throws when Multicall3 answers fewer calls than it got', async () => {
    const results = [{ success: true, returnData: word(500n) }];
    answers['eth_call'] = { result: aggregate3Answer(results) };
    await expect(read()).rejects.toThrow('Multicall3 did not answer all 2 calls');
  });

  it('throws when no token contract is at the address', async () => {
    answers['eth_call'] = { result: '0x' };
    await expect(read([TOKEN])).rejects.toThrow(`${TOKEN.caip19} did not answer with a balance`);
  });
});
