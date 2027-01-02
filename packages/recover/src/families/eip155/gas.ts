import type { UnsignedSweep } from '@zkpay/core';
import type { FetchEip155Reader } from '@zkpay/chains/evm';
import {
  simulateSweep,
  type EvmUnsignedSweepPayload,
  type SweepSimulation,
} from '@zkpay/chains/evm/sweep';
import { SweepConflictError } from '../../errors.js';

type Call = Pick<EvmUnsignedSweepPayload, 'from' | 'to' | 'data'>;

/** The limit of one transaction since EIP-7825. */
const MOST_GAS = 2n ** 24n;

function capGas(gas: bigint): bigint {
  return gas < MOST_GAS ? gas : MOST_GAS;
}

export async function estimateGas(
  { from, to, data }: Call,
  { request }: FetchEip155Reader,
): Promise<bigint> {
  const estimate = await request({ method: 'eth_estimateGas', params: [{ from, to, data }] });
  return capGas((BigInt(estimate as string) * 5n) / 4n);
}

export function dryRun(
  unsigned: UnsignedSweep,
  reader: FetchEip155Reader,
  gas = MOST_GAS,
): Promise<SweepSimulation> {
  return simulateSweep(unsigned, reader, { gas });
}

function countSwept(simulation: SweepSimulation): number {
  return simulation.ok ? (simulation.outcome?.swept.length ?? 0) : -1;
}

/** With too little gas for a transfer, the contract can keep the money and still succeed. */
export async function findGasLimit(
  unsigned: UnsignedSweep,
  reader: FetchEip155Reader,
): Promise<bigint> {
  const simulation = await dryRun(unsigned, reader);
  if (simulation.ok && simulation.outcome?.swept.length === 0) {
    throw new SweepConflictError('the transaction would not move anything now');
  }
  const wanted = countSwept(simulation);
  let gas = await estimateGas(unsigned.payload as EvmUnsignedSweepPayload, reader);
  while (gas < MOST_GAS && countSwept(await dryRun(unsigned, reader, gas)) < wanted) {
    gas = capGas(gas * 2n);
  }
  return gas;
}
