import { address, createNoopSigner, type TransactionSigner } from '@solana/kit';
import {
  digest,
  type AssetRef,
  type DecodedId,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
} from '@zkpay/core';
import { computeFee } from '../fee.js';
import { requireDistinctAssets } from '../sweep-assets.js';
import { formatSolanaAddress } from './address.js';
import { deriveDeposit } from './deposit.js';
import { toAddress, toSweepInstruction, type TokenSweepOptions } from './sweep-instructions.js';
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
export type { SolanaHookExtraAccount } from './sweep-instructions.js';
export { readSweepOutcome } from './sweep-outcome.js';
export { simulateSweep } from './sweep-simulation.js';
export { toTransactionMessage, type SolanaTransactionLifetime } from './transaction.js';
export type { SolanaUnsignedSweepPayload };

export interface SolanaSweepAssetInput extends TokenSweepOptions {
  readonly asset: AssetRef;
  /** What the deposit holds, for the summary. The program always sweeps the whole balance. */
  readonly amount: bigint;
}

export interface SolanaSweepOptions extends SweepOptions {
  /** Signs for `sender`. Without it, the transaction still needs the signature. */
  readonly sweeperSigner?: TransactionSigner;
  /** At most one entry for each asset. */
  readonly assetDetails?: readonly SolanaSweepAssetInput[];
}

function toSigner({ sender, sweeperSigner }: SolanaSweepOptions): TransactionSigner {
  if (sweeperSigner === undefined) return createNoopSigner(address(sender));
  if (sweeperSigner.address === sender) return sweeperSigner;
  throw new RangeError('sweeperSigner has to sign for sender');
}

/**
 * Builds the instructions that sweep these assets out of the deposit of one payment. The amounts in
 * the summary are what the balances promise. Only `readSweepOutcome` says what a sent sweep moved.
 */
export function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  options: SolanaSweepOptions,
): UnsignedSweep {
  const { assetDetails = [] } = options;
  requireDistinctAssets(assets);
  requireDistinctAssets(assetDetails.map(({ asset }) => asset), 'assetDetails entry for');
  const { destination } = id.fields;
  const { address: depositAddress, raw: deposit } = deriveDeposit(id, anchor);
  const sweeper = toSigner(options);
  const idDigest = digest(id.payload);
  const accounts = { program: anchor.anchor, sweeper, deposit, destination, digest: idDigest };
  const rows = assets.map((asset) => ({
    amount: 0n,
    ...assetDetails.find((detail) => detail.asset.caip19 === asset.caip19),
    asset,
  }));
  const payload: SolanaUnsignedSweepPayload = {
    programAddress: toAddress(anchor.anchor),
    feePayer: sweeper,
    digest: idDigest,
    instructions: rows.map(({ asset, ...detail }) => toSweepInstruction(accounts, asset, detail)),
  };
  return {
    family: 'solana',
    payload,
    summary: {
      deposit: depositAddress,
      destination: formatSolanaAddress(destination),
      assets: rows.map(({ asset, amount }) => ({ asset, amount, ...computeFee(amount) })),
    },
  };
}
