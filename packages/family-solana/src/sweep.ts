import {
  AccountRole,
  type AccountMeta,
  type Address,
  type Blockhash,
  type Instruction,
  type TransactionSigner,
  address,
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';
import {
  type AssetRef,
  type DecodedId,
  type SweepAssetSummary,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
  digest,
} from '@zkpay/core';
import { assertVerifiedAnchorForId } from '@zkpay/core/adapter-internal';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  FAMILY_SOLANA_FAMILY,
  MAX_HOOK_EXTRAS,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  computeSolanaFee,
} from './constants.js';
import {
  decodeSolanaAssetTerm,
  decodeSolanaPubkeyRaw,
  deriveSolanaAta,
  deriveSolanaDepositPda,
  formatSolanaAddress,
} from './pda.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';
import {
  getSweepNativeInstruction,
  getSweepTokenInstruction,
} from './generated/instructions/index.js';

export * from './generated/index.js';

export interface SolanaHookExtraAccount {
  readonly address: string;
  readonly isWritable: boolean;
}

export interface SolanaSweepAssetInput {
  readonly asset: AssetRef;
  /** Current deposit balance for summary & fee computation (not passed to on-chain instruction). */
  readonly amount: bigint;
  /** Whether the treasury account/ATA is currently able to receive fees (`fee_to` prediction). */
  readonly treasuryCanReceiveFee?: boolean;
  /**
   * Token account to sweep: any account of this mint whose token owner is the deposit.
   * Defaults to the deposit's associated token account. One call sweeps one account per asset.
   */
  readonly tokenAccount?: string;
  /**
   * Optional Token-2022 transfer-hook extra accounts for this mint (union of merchant + fee legs).
   * Deduplicated automatically, capped at `MAX_HOOK_EXTRAS` (20), and always passed non-signer (`D-165`).
   */
  readonly hookExtras?: readonly SolanaHookExtraAccount[];
}

export interface SolanaSweepOptions extends SweepOptions {
  /** Recent blockhash for building a v0 transaction message (`D-89`). */
  readonly recentBlockhash?: {
    readonly blockhash: Blockhash;
    readonly lastValidBlockHeight: bigint;
  };
  /** Optional override for the sweeper signer (defaults to a noop signer for `sender`). */
  readonly sweeperSigner?: TransactionSigner;
  /** Per-asset balances and optional Token-2022 hook extras, at most one entry per asset. */
  readonly assetDetails?: readonly SolanaSweepAssetInput[];
  /** Override treasury address (defaults to `anchor.constants.treasury` or `SOLANA_1_SCHEME.treasury`). */
  readonly treasury?: string;
}

export interface SolanaUnsignedSweepPayload {
  readonly version: 0;
  readonly programAddress: Address;
  readonly instructions: readonly Instruction[];
  readonly v0Message?: ReturnType<typeof createV0SweepMessage>;
}

/**
 * Deduplicates Token-2022 transfer-hook extra accounts across merchant and fee legs (`D-165`):
 * - Preserves first-seen order.
 * - Escalates `isWritable` to `true` if either leg requires write access.
 * - Strictly forces every extra to non-signer (`AccountRole.READONLY` or `AccountRole.WRITABLE`).
 * - Throws `RangeError` if the deduplicated union exceeds `MAX_HOOK_EXTRAS` (20).
 */
export function buildHookExtrasUnion(
  ...legExtraLists: readonly (readonly SolanaHookExtraAccount[])[]
): AccountMeta[] {
  const byAddress = new Map<string, boolean>();
  const order: string[] = [];

  for (const list of legExtraLists) {
    for (const extra of list) {
      const existing = byAddress.get(extra.address);
      if (existing === undefined) {
        byAddress.set(extra.address, extra.isWritable);
        order.push(extra.address);
      } else if (extra.isWritable && !existing) {
        byAddress.set(extra.address, true);
      }
    }
  }

  if (order.length > MAX_HOOK_EXTRAS) {
    throw new RangeError(
      `Deduplicated hook extras (${String(order.length)}) exceed MAX_HOOK_EXTRAS (${String(MAX_HOOK_EXTRAS)})`,
    );
  }

  return order.map((addr) => {
    const isWritable = byAddress.get(addr) === true;
    return {
      address: address(addr),
      role: isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
    };
  });
}

function createV0SweepMessage(
  feePayer: Address,
  instructions: readonly Instruction[],
  lifetime: { readonly blockhash: Blockhash; readonly lastValidBlockHeight: bigint },
) {
  return pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(feePayer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(lifetime, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx),
  );
}

/**
 * Builds unsigned `solana/1` sweep instructions (`sweep_native` and/or `sweep_token`) and
 * an optional Solana v0 transaction message (`SDK-05`, `D-89`, `D-165`).
 */
export function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  options: SolanaSweepOptions,
): UnsignedSweep {
  assertVerifiedAnchorForId(id, anchor, FAMILY_SOLANA_FAMILY);

  const idDigest = digest(id.payload);
  const programIdStr =
    typeof anchor.constants['programId'] === 'string'
      ? anchor.constants['programId']
      : formatSolanaAddress(id.fields.anchor);
  const treasuryStr =
    options.treasury ??
    (typeof anchor.constants['treasury'] === 'string'
      ? anchor.constants['treasury']
      : SOLANA_1_SCHEME.treasury);

  const programAddress = address(programIdStr);
  const destinationStr = formatSolanaAddress(id.fields.destination);
  const depositPda = deriveSolanaDepositPda(id.fields.anchor, id.fields.destination, idDigest);
  const treasuryBytes = decodeSolanaPubkeyRaw(treasuryStr);
  const sweeperSigner = options.sweeperSigner ?? createNoopSigner(address(options.sender));

  const detailsByCaip = new Map<string, SolanaSweepAssetInput>();
  for (const detail of options.assetDetails ?? []) {
    if (detailsByCaip.has(detail.asset.caip19)) {
      throw new RangeError(`Duplicate assetDetails entry for ${detail.asset.caip19}`);
    }
    detailsByCaip.set(detail.asset.caip19, detail);
  }

  const instructions: Instruction[] = [];
  const summaryAssets: SweepAssetSummary[] = [];
  const seen = new Set<string>();

  for (const asset of assets) {
    if (seen.has(asset.caip19)) {
      throw new RangeError(`Duplicate asset ${asset.caip19}`);
    }
    seen.add(asset.caip19);
    const detail = detailsByCaip.get(asset.caip19);
    const amount = detail?.amount ?? 0n;
    const treasuryCanReceive = detail?.treasuryCanReceiveFee ?? true;

    let fee = 0n;
    let merchant = 0n;
    if (amount > 1n) {
      if (treasuryCanReceive) {
        const split = computeSolanaFee(amount);
        fee = split.fee;
        merchant = split.merchant;
      } else {
        fee = 0n;
        merchant = amount;
      }
    }

    summaryAssets.push({ asset, amount, merchant, fee });

    if (asset.raw === null) {
      if (detail?.tokenAccount !== undefined) {
        throw new RangeError('A token account cannot be set for the native coin');
      }
      const ix = getSweepNativeInstruction(
        {
          deposit: address(depositPda.address),
          destination: address(destinationStr),
          treasury: address(treasuryStr),
          systemProgram: address(SYSTEM_PROGRAM_ID),
          digest: idDigest,
        },
        { programAddress },
      );
      instructions.push(ix);
      continue;
    }

    if (asset.raw.length !== 33) {
      throw new RangeError(
        `Solana sweep asset.raw must be null (native) or 33 bytes (1B token program + 32B mint); got ${String(asset.raw.length)}`,
      );
    }
    const decoded = decodeSolanaAssetTerm(asset.raw);
    const depositTokenAccount =
      detail?.tokenAccount ??
      deriveSolanaAta(depositPda.addressBytes, decoded.tokenProgramBytes, decoded.mintBytes)
        .address;
    const destAta = deriveSolanaAta(
      id.fields.destination,
      decoded.tokenProgramBytes,
      decoded.mintBytes,
    );
    const treasuryAta = deriveSolanaAta(
      treasuryBytes,
      decoded.tokenProgramBytes,
      decoded.mintBytes,
    );

    const hookExtrasInput = detail?.hookExtras ?? [];
    if (hookExtrasInput.length > 0 && decoded.tokenProgramId === TOKEN_PROGRAM_ID) {
      throw new RangeError('Hook extras are not allowed for classic SPL Token mints');
    }
    const hookExtraMetas =
      decoded.tokenProgramId === TOKEN_2022_PROGRAM_ID
        ? buildHookExtrasUnion(hookExtrasInput)
        : [];

    const baseIx = getSweepTokenInstruction(
      {
        sweeper: sweeperSigner,
        deposit: address(depositPda.address),
        depositTokenAccount: address(depositTokenAccount),
        mint: address(decoded.mint),
        destination: address(destinationStr),
        destinationAta: address(destAta.address),
        treasuryAta: address(treasuryAta.address),
        tokenProgram: address(decoded.tokenProgramId),
        associatedTokenProgram: address(ASSOCIATED_TOKEN_PROGRAM_ID),
        systemProgram: address(SYSTEM_PROGRAM_ID),
        digest: idDigest,
      },
      { programAddress },
    );

    const finalIx: Instruction =
      hookExtraMetas.length > 0
        ? Object.freeze({
            programAddress: baseIx.programAddress,
            data: baseIx.data,
            accounts: [...baseIx.accounts, ...hookExtraMetas],
          })
        : baseIx;

    instructions.push(finalIx);
  }

  const payload: SolanaUnsignedSweepPayload =
    options.recentBlockhash !== undefined
      ? {
          version: 0,
          programAddress,
          instructions,
          v0Message: createV0SweepMessage(
            address(options.sender),
            instructions,
            options.recentBlockhash,
          ),
        }
      : {
          version: 0,
          programAddress,
          instructions,
        };

  return {
    family: 'solana',
    payload,
    summary: {
      destination: destinationStr,
      assets: summaryAssets,
    },
  };
}

export interface SolanaSimulationRpc {
  simulateTransaction(
    encodedBase64Tx: string,
    config: {
      readonly commitment: 'confirmed';
      readonly encoding: 'base64';
      readonly sigVerify: false;
      readonly replaceRecentBlockhash: true;
    },
  ): Promise<{
    readonly value: {
      readonly err: unknown;
      readonly logs: readonly string[] | null;
      readonly unitsConsumed?: number | bigint;
    };
  }>;
}

export interface SolanaSweepSimulationResult {
  readonly ok: boolean;
  readonly err: unknown;
  readonly logs: readonly string[];
  readonly unitsConsumed: bigint | null;
}

/**
 * Simulates an unsigned base64-encoded Solana sweep transaction without signature verification.
 */
export async function simulateSweep(
  encodedBase64Tx: string,
  rpc: SolanaSimulationRpc,
): Promise<SolanaSweepSimulationResult> {
  const res = await rpc.simulateTransaction(encodedBase64Tx, {
    commitment: 'confirmed',
    encoding: 'base64',
    sigVerify: false,
    replaceRecentBlockhash: true,
  });
  return {
    ok: res.value.err === null,
    err: res.value.err,
    logs: res.value.logs ?? [],
    unitsConsumed:
      res.value.unitsConsumed !== undefined ? BigInt(res.value.unitsConsumed) : null,
  };
}
