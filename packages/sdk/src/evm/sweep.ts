import {
  digest,
  type AssetRef,
  type DecodedId,
  type Eip155Reader,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
} from '@zkpay/core';
import { toPrefixedHex } from '@zkpay/core/bytes';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import { computeFee } from '../fee.js';
import { requireDistinctAssets } from '../sweep-assets.js';
import { ZKPAY_DEPOSIT_FACTORY_ABI, toTokenAddress } from './abi.js';
import { formatEip55Address, parseEip55Address } from './address.js';
import { readBalances } from './balances.js';
import { deriveDeposit } from './deposit.js';
import { schemeConstants } from './scheme.js';
import { EIP155_1_FACTORY_INITCODE } from './schemes/eip155-1.initcode.gen.js';

export { computeFee as computeEip155Fee } from '../fee.js';
export type { SweepSimulation } from '../sweep-outcome.js';
export { readSweepOutcome } from './sweep-outcome.js';
export { simulateSweep, type EvmSimulationOptions } from './sweep-simulation.js';
export { ZKPAY_DEPOSIT_FACTORY_ABI };

export interface EvmUnsignedSweepPayload {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
  readonly from: Address;
}

export interface EvmSweepOptions extends SweepOptions {
  /** Reads the balances for the summary. */
  readonly reader?: Eip155Reader;
  /** Balances the caller already read, by CAIP-19 id. `reader` is then not asked. */
  readonly balances?: Readonly<Record<string, bigint>>;
}

function normalizeSender(sender: string): Address {
  return formatEip55Address(parseEip55Address(sender));
}

/**
 * Builds the transaction that sweeps these assets out of the deposit of one payment. The amounts in
 * the summary are what the balances promise. Only `readSweepOutcome` says what a sent sweep moved.
 */
export async function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  { sender, reader, balances }: EvmSweepOptions,
): Promise<UnsignedSweep> {
  requireDistinctAssets(assets);
  const deposit = deriveDeposit(id, anchor);
  const destination = formatEip55Address(id.fields.destination);
  const read =
    balances === undefined && reader !== undefined
      ? await readBalances(deposit, assets, reader)
      : assets.map((asset) => ({ asset, amount: balances?.[asset.caip19] ?? 0n }));
  const payload: EvmUnsignedSweepPayload = {
    to: formatEip55Address(anchor.anchor),
    data: encodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'sweep',
      args: [destination, toPrefixedHex(digest(id.payload)), assets.map(toTokenAddress)],
    }),
    value: 0n,
    from: normalizeSender(sender),
  };
  return {
    family: 'eip155',
    payload,
    summary: {
      deposit: deposit.address,
      destination,
      assets: read.map(({ asset, amount }) => ({ asset, amount, ...computeFee(amount) })),
    },
  };
}

/**
 * Builds the one transaction that deploys the factory on a chain without it. The factory gets the
 * same address everywhere, because Nick's proxy deploys it.
 */
export function buildDeployFactoryTx(sender: string): EvmUnsignedSweepPayload {
  const { nickProxy, saltFactory } = schemeConstants();
  return {
    to: nickProxy as Address,
    data: `${saltFactory as Hex}${EIP155_1_FACTORY_INITCODE.slice(2)}`,
    value: 0n,
    from: normalizeSender(sender),
  };
}
