import type { UnsignedSweep } from '@zkpay/core';
import type { FetchEip155Reader } from '@zkpay/sdk/evm';
import {
  simulateSweep,
  type EvmUnsignedSweepPayload,
  type SweepSimulation,
} from '@zkpay/sdk/evm/sweep';

type Call = Pick<EvmUnsignedSweepPayload, 'from' | 'to' | 'data'>;

/** What one transaction may use since EIP-7825. */
const MOST_GAS = 2n ** 24n;

function capGas(gas: bigint): bigint {
  return gas < MOST_GAS ? gas : MOST_GAS;
}

/** A quarter more than the node says, because the state can change until the transaction is mined. */
export async function estimateGas(
  { from, to, data }: Call,
  { request }: FetchEip155Reader,
): Promise<bigint> {
  const estimate = await request({ method: 'eth_estimateGas', params: [{ from, to, data }] });
  return capGas((BigInt(estimate as string) * 5n) / 4n);
}

/** Runs the sweep without sending it, with as much gas as a transaction can have. */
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

/**
 * Finds a gas limit with which the sweep forwards all that it can. The estimate of a node is not
 * enough: with too little gas for a transfer, the contract can keep the money and still succeed.
 */
export async function findGasLimit(
  unsigned: UnsignedSweep,
  reader: FetchEip155Reader,
): Promise<bigint> {
  const wanted = countSwept(await dryRun(unsigned, reader));
  let gas = await estimateGas(unsigned.payload as EvmUnsignedSweepPayload, reader);
  while (gas < MOST_GAS && countSwept(await dryRun(unsigned, reader, gas)) < wanted) {
    gas = capGas(gas * 2n);
  }
  return gas;
}
