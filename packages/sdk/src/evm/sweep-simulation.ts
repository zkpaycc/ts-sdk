import type { Eip155Reader, UnsignedSweep } from '@zkpay/core';
import { bytesEqual, hexToBytes, toPrefixedHex } from '@zkpay/core/bytes';
import { decodeErrorResult, isHex, type Hex } from 'viem';
import { RpcError } from '../errors.js';
import { computeFee } from '../fee.js';
import { toSweepOutcome, type AssetRecord, type SweepSimulation } from '../sweep-outcome.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI } from './abi.js';
import { parseEip55Address } from './address.js';
import { toBalance, toBalanceCall } from './balances.js';
import { callInOrder, hasMulticall3 } from './multicall.js';
import type { EvmUnsignedSweepPayload } from './sweep.js';

const REVERT_CODE = 3;
const ADDRESS_LENGTH = 20;

export interface EvmSimulationOptions {
  /** Gas limit of the dry run. Without it, the node gives as much as it allows. */
  readonly gas?: bigint;
}

function describeRevert(data: unknown): string {
  try {
    const { errorName } = decodeErrorResult({ abi: ZKPAY_DEPOSIT_FACTORY_ABI, data: data as Hex });
    return `The sweep reverts with ${errorName}`;
  } catch {
    return isHex(data) && data !== '0x' ? `The sweep reverts with ${data}` : 'The sweep reverts';
  }
}

function isRevert(err: unknown): err is RpcError {
  return (
    err instanceof RpcError &&
    (err.rpcCode === REVERT_CODE ||
      err.data !== undefined ||
      /revert|out ?of ?gas/i.test(err.message))
  );
}

/** The factory answers with the address of the deposit. An address without code answers nothing. */
function isFactoryAnswer(returnData: Uint8Array, deposit: Uint8Array): boolean {
  return bytesEqual(returnData.subarray(-ADDRESS_LENGTH), deposit);
}

/** The state before and after the sweep shows what moved, for contracts and tokens of any kind. */
async function simulateMoves(
  unsigned: UnsignedSweep,
  reader: Eip155Reader,
  { gas }: EvmSimulationOptions,
): Promise<SweepSimulation> {
  const { to, data } = unsigned.payload as EvmUnsignedSweepPayload;
  const deposit = parseEip55Address(unsigned.summary.deposit);
  const assets = unsigned.summary.assets.map(({ asset }) => asset);
  const balanceCalls = assets.map((asset) => toBalanceCall(asset, deposit));
  const sweepCall = { target: parseEip55Address(to), data: hexToBytes(data) };
  const results = await callInOrder(reader, [...balanceCalls, sweepCall, ...balanceCalls], gas);

  const sweep = results[assets.length];
  if (sweep?.success !== true) {
    return { ok: false, error: describeRevert(sweep && toPrefixedHex(sweep.returnData)) };
  }
  if (!isFactoryAnswer(sweep.returnData, deposit)) return noFactory(to);

  const outcome = toSweepOutcome(unsigned, (asset): AssetRecord => {
    const index = assets.indexOf(asset);
    const before = toBalance(results[index]);
    const after = toBalance(results[assets.length + 1 + index]);
    if (before === undefined || after === undefined || before <= 1n) return 'no-record';
    return after < before ? computeFee(before - after) : 'payout-deferred';
  });
  return { ok: true, outcome };
}

async function simulateCall(
  { payload, summary }: UnsignedSweep,
  reader: Eip155Reader,
  options: EvmSimulationOptions,
): Promise<SweepSimulation> {
  const { to, data } = payload as EvmUnsignedSweepPayload;
  const returnData = await reader.call({ to, data: hexToBytes(data), ...options });
  return isFactoryAnswer(returnData, parseEip55Address(summary.deposit))
    ? { ok: true, outcome: null }
    : noFactory(to);
}

function noFactory(factory: string): SweepSimulation {
  return { ok: false, error: `There is no zkpay factory at ${factory} on this chain` };
}

/**
 * Runs the sweep on the current state without sending it. On a chain without Multicall3 the outcome
 * is `null`: the sweep does not revert, but a destination that refuses the money would not show.
 * Throws when the chain cannot be read.
 */
export async function simulateSweep(
  unsigned: UnsignedSweep,
  reader: Eip155Reader,
  options: EvmSimulationOptions = {},
): Promise<SweepSimulation> {
  try {
    return (await hasMulticall3(reader))
      ? await simulateMoves(unsigned, reader, options)
      : await simulateCall(unsigned, reader, options);
  } catch (err: unknown) {
    if (!isRevert(err)) throw err;
    return { ok: false, error: err.data === undefined ? err.message : describeRevert(err.data) };
  }
}
