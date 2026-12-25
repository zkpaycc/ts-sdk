import type { UnsignedSweep } from '@zkpay/core';
import { schemeConstants, type FetchEip155Reader } from '@zkpay/sdk/evm';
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

/** The contract keeps this back for the fee, and a call gets 63 of 64 parts of the gas that is left. */
function reservedGas(): bigint {
  const { feeGas, feeOverhead } = schemeConstants();
  return BigInt(Math.ceil((feeGas * 64) / 63) + feeOverhead);
}

function countSwept(simulation: SweepSimulation): number {
  return simulation.ok ? (simulation.outcome?.swept.length ?? 0) : -1;
}

/**
 * Finds a gas limit that pays out all that the sweep can pay out. The estimate of a node is not
 * enough: with too little gas for a payout, the contract can keep the money and still succeed.
 */
export async function findGasLimit(
  unsigned: UnsignedSweep,
  reader: FetchEip155Reader,
): Promise<bigint> {
  const estimate = await estimateGas(unsigned.payload as EvmUnsignedSweepPayload, reader);
  const wanted = countSwept(await simulateSweep(unsigned, reader));
  let gas = capGas(estimate + reservedGas());
  while (gas < MOST_GAS && countSwept(await simulateSweep(unsigned, reader, { gas })) < wanted) {
    gas = capGas(gas * 2n);
  }
  return gas;
}
