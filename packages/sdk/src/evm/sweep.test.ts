import { digest } from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import { decodeFunctionData, encodeErrorResult, zeroAddress } from 'viem';
import { afterEach, describe, expect, it } from 'vitest';
import { MERCHANT, makeEvmPayment, nativeAsset, tokenAsset } from '../../test/evm/payment.js';
import {
  startJsonRpcServer,
  type AnswerCall,
  type JsonRpcReply,
  type JsonRpcServer,
} from '../../test/json-rpc-server.js';
import { createEip155Reader } from './reader.js';
import { schemeConstants } from './scheme.js';
import {
  ZKPAY_DEPOSIT_FACTORY_ABI,
  buildDeployFactoryTx,
  buildSweep,
  simulateSweep,
  type EvmUnsignedSweepPayload,
} from './sweep.js';

const SENDER = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TOKEN_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const COIN = nativeAsset();
const TOKEN = tokenAsset(TOKEN_ADDRESS);
const { id, anchor, deposit } = await makeEvmPayment();

describe('buildSweep', () => {
  it('calls the factory for the deposit of the payment', async () => {
    const { payload } = await buildSweep(id, anchor, [COIN, TOKEN], { sender: SENDER });
    const { to, from, value, data } = payload as EvmUnsignedSweepPayload;

    expect({ to, from, value }).toEqual({
      to: schemeConstants().factory,
      from: SENDER,
      value: 0n,
    });
    expect(decodeFunctionData({ abi: ZKPAY_DEPOSIT_FACTORY_ABI, data })).toEqual({
      functionName: 'sweep',
      args: [MERCHANT, toPrefixedHex(digest(id.payload)), [zeroAddress, TOKEN_ADDRESS]],
    });
  });

  it('says what the balances promise', async () => {
    const { summary } = await buildSweep(id, anchor, [COIN, TOKEN], {
      sender: SENDER,
      balances: { [COIN.caip19]: 201n, [TOKEN.caip19]: 1_000_000n },
    });
    expect(summary).toEqual({
      deposit: deposit.address,
      destination: MERCHANT,
      assets: [
        { asset: COIN, amount: 201n, merchant: 199n, fee: 2n },
        { asset: TOKEN, amount: 1_000_000n, merchant: 995_000n, fee: 5_000n },
      ],
    });
  });
});

describe('buildDeployFactoryTx', () => {
  it('sends the factory through the deterministic deployer', () => {
    const { nickProxy, saltFactory } = schemeConstants();
    const { to, data, from } = buildDeployFactoryTx(SENDER);
    expect({ to, from }).toEqual({ to: nickProxy, from: SENDER });
    expect(data.startsWith(saltFactory)).toBe(true);
  });
});

describe('simulateSweep on a chain without Multicall3', () => {
  let server: JsonRpcServer;

  afterEach(() => {
    server.close();
  });

  async function simulate(sweepReply: JsonRpcReply) {
    const answer: AnswerCall = ({ method }) =>
      method === 'eth_getCode' ? { result: '0x' } : sweepReply;
    server = await startJsonRpcServer(answer);
    const unsigned = await buildSweep(id, anchor, [COIN], { sender: SENDER });
    return simulateSweep(unsigned, createEip155Reader(server.url));
  }

  it('says that it cannot show the outcome', async () => {
    const result = `0x${'0'.repeat(24)}${deposit.address.slice(2)}`;
    await expect(simulate({ result })).resolves.toEqual({ ok: true, outcome: null });
  });

  it('names the error of the contract', async () => {
    const data = encodeErrorResult({ abi: ZKPAY_DEPOSIT_FACTORY_ABI, errorName: 'RanOutOfGas' });
    const error = { code: 3, message: 'execution reverted', data };
    await expect(simulate({ error })).resolves.toEqual({
      ok: false,
      error: 'The sweep reverts with RanOutOfGas',
    });
  });

  it.each(['out of gas', 'EVM error OutOfGas'])('takes "%s" for a failed sweep', async (message) => {
    await expect(simulate({ error: { code: -32_000, message } })).resolves.toMatchObject({
      ok: false,
      error: expect.stringContaining(message) as string,
    });
  });

  it('throws when the node could not run it', async () => {
    const error = { code: -32_005, message: 'rate limited' };
    await expect(simulate({ error })).rejects.toThrow('rate limited');
  });

  it('throws when the node does not answer', async () => {
    await expect(simulate({ status: 503 })).rejects.toThrow('HTTP 503');
  });
});
