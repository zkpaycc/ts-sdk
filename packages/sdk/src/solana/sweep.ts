import { address, createNoopSigner, type TransactionSigner } from '@solana/kit';
import {
  computeProtocolFee,
  type AssetRef,
  type DecodedId,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
} from '@zkpay/core';
import { requireDistinctAssets } from '../sweep-assets.js';
import {
  deriveDepositAccounts,
  toSweepInstructions,
  type TokenSweepOptions,
} from './sweep-instructions.js';
import type { SolanaUnsignedSweepPayload } from './transaction.js';

export type { SweepSimulation } from '../sweep-outcome.js';
export {
  getSweepNativeInstruction,
  getSweepTokenInstruction,
} from './generated/instructions/index.js';
export {
  ZkpayInstruction,
  parseZkpayInstruction,
  type ParsedZkpayInstruction,
} from './generated/programs/index.js';
export { getCreateAssociatedTokenIdempotentInstruction } from './instructions.js';
export { readSweepOutcome } from './sweep-outcome.js';
export { simulateSweep } from './sweep-simulation.js';
export { toTransactionMessage, type SolanaTransactionLifetime } from './transaction.js';
export type { SolanaUnsignedSweepPayload };

export interface SolanaSweepAssetInput extends TokenSweepOptions {
  readonly asset: AssetRef;
  /** Only for the summary. The program always sweeps the whole balance. */
  readonly amount: bigint;
}

export interface SolanaSweepOptions extends SweepOptions {
  readonly sweeperSigner?: TransactionSigner;
  readonly assetDetails?: readonly SolanaSweepAssetInput[];
}

function toSigner({ sender, sweeperSigner }: SolanaSweepOptions): TransactionSigner {
  if (sweeperSigner === undefined) return createNoopSigner(address(sender));
  if (sweeperSigner.address === sender) return sweeperSigner;
  throw new RangeError('sweeperSigner has to sign for sender');
}

/** Only `readSweepOutcome` says what a sent sweep moved. The summary is an estimate. */
export function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  options: SolanaSweepOptions,
): UnsignedSweep {
  const { assetDetails = [] } = options;
  requireDistinctAssets(assets);
  requireDistinctAssets(assetDetails.map(({ asset }) => asset), 'assetDetails entry for');
  const accounts = deriveDepositAccounts(id, anchor);
  const sweeper = toSigner(options);
  const rows = assets.map((asset) => ({
    amount: 0n,
    ...assetDetails.find((detail) => detail.asset.caip19 === asset.caip19),
    asset,
  }));
  const payload: SolanaUnsignedSweepPayload = {
    programAddress: accounts.program,
    feePayer: sweeper,
    digest: accounts.digest,
    instructions: rows.flatMap(({ asset, ...detail }) =>
      toSweepInstructions(accounts, sweeper.address, asset, detail),
    ),
  };
  return {
    family: 'solana',
    payload,
    summary: {
      deposit: accounts.deposit,
      destination: accounts.destination,
      assets: rows.map(({ asset, amount }) => ({ asset, amount, ...computeProtocolFee(amount) })),
    },
  };
}
