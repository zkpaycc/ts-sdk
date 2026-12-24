import type { Keypair } from '@mysten/sui/cryptography';
import type {
  AssetRef,
  Balance,
  DecodedId,
  SuiReader,
  SweepAssetSummary,
  VerifiedAnchor,
} from '@zkpay/core';
import { suiAdapter } from '@zkpay/family-sui';
import { createSuiGrpcReader } from '@zkpay/family-sui/grpc';
import {
  buildSweep as buildSuiSweep,
  simulateSweep as simulateSuiSweep,
  type SuiUnsignedSweepPayload,
} from '@zkpay/family-sui/sweep';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { formatRpcSuggestions, isSuiGraphqlUrl } from '../assets.js';
import { RECOVER_EXIT_CODES, RecoverCliError } from '../exit-codes.js';
import {
  loadSecretFromSource,
  parseSuiKey,
  type KeySource,
  type LoadSecretOptions,
} from '../keys.js';

// Per-PTB asset chunk size to stay safely below Sui's per-transaction event and command caps (SDK-15).
const MAX_ASSETS_PER_SUI_PTB = 200;
const DUMMY_SUI_SENDER =
  '0x0000000000000000000000000000000000000000000000000000000000000001';

export interface SuiSweepResult {
  readonly family: 'sui';
  readonly destination: string;
  readonly assets: readonly SweepAssetSummary[];
  readonly unsignedBase64?: readonly string[];
  readonly txHashes?: readonly string[];
  readonly txHash?: string;
  readonly aborted?: boolean;
}

export interface SweepSuiOptions extends LoadSecretOptions {
  readonly caip2: string | undefined;
  readonly keySource?: KeySource;
  readonly sender?: string;
  readonly printUnsigned: boolean;
  readonly yes: boolean;
  readonly confirm: (summaryText: string) => Promise<boolean>;
}

export function resolveSuiGrpcNetwork(caip2: string | undefined): 'mainnet' | 'testnet' | 'localnet' {
  if (caip2 === 'sui:mainnet') return 'mainnet';
  if (caip2 === 'sui:testnet') return 'testnet';
  return 'localnet';
}

/** The gRPC fullnode answers every read except for a transaction that it has pruned. */
export function createSuiReader(
  rpcUrl: string,
  historyRpc: string | undefined,
  caip2: string | undefined,
): SuiReader {
  if (isSuiGraphqlUrl(rpcUrl)) {
    if (historyRpc !== undefined) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        '--history-rpc needs a Sui gRPC --rpc URL; a GraphQL --rpc URL already serves old transactions',
      );
    }
    return suiAdapter.createReader(rpcUrl);
  }
  const publicRpcs = caip2 !== undefined ? getPublicRpcs(caip2) : [];
  const historyUrl = historyRpc ?? publicRpcs.find(isSuiGraphqlUrl);
  return createSuiGrpcReader(rpcUrl, {
    network: resolveSuiGrpcNetwork(caip2),
    ...(historyUrl !== undefined ? { historyUrl } : {}),
  });
}

export function assertSuiGrpcUrl(rpcUrl: string, caip2: string | undefined): void {
  if (!isSuiGraphqlUrl(rpcUrl)) return;
  throw new RecoverCliError(
    RECOVER_EXIT_CODES.USAGE,
    ['Sui sweep needs a gRPC fullnode --rpc URL, not a GraphQL one.', ...formatRpcSuggestions(caip2)].join('\n'),
  );
}

/**
 * Simulates, previews, optionally prints unsigned PTB bytes, and sweeps both coin objects
 * (`sweep_coins<T>`) and settled address balances (`sweep_balance<T>`) in one run, chunking across
 * PTBs if needed to stay under Sui's per-transaction event cap (`SDK-15`, `D-132`, `D-166`).
 */
export async function sweepSui(
  decoded: DecodedId,
  anchor: VerifiedAnchor,
  balances: readonly Balance[],
  rpcUrl: string,
  opts: SweepSuiOptions,
): Promise<SuiSweepResult> {
  // Group coin-objects and address-balance entries per asset
  const byCaip = new Map<
    string,
    { readonly asset: AssetRef; coinObjects: bigint; addressBalance: bigint }
  >();
  for (const b of balances) {
    let entry = byCaip.get(b.asset.caip19);
    if (entry === undefined) {
      entry = { asset: b.asset, coinObjects: 0n, addressBalance: 0n };
      byCaip.set(b.asset.caip19, entry);
    }
    if (b.form === 'address-balance') {
      entry.addressBalance += b.amount;
    } else {
      entry.coinObjects += b.amount;
    }
  }

  const sweepableAssets: AssetRef[] = [];
  for (const entry of byCaip.values()) {
    if (entry.coinObjects > 1n || entry.addressBalance > 1n) {
      sweepableAssets.push(entry.asset);
    }
  }

  if (sweepableAssets.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.NOTHING_TO_SWEEP,
      'Nothing to sweep: all checked Sui coin-object and address balances are <= 1 atomic unit',
    );
  }

  let signer: Keypair | undefined;
  let senderStr: string;
  if (opts.printUnsigned) {
    senderStr = opts.sender ?? DUMMY_SUI_SENDER;
  } else {
    if (opts.keySource === undefined) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        'Missing required --key <source> (file:<path>, env:<VAR>, or prompt). Or pass --print-unsigned for offline signing.',
      );
    }
    const secret = await loadSecretFromSource(opts.keySource, opts);
    signer = parseSuiKey(secret);
    senderStr = signer.toSuiAddress();
  }

  const grpcReader = createSuiGrpcReader(rpcUrl, {
    network: resolveSuiGrpcNetwork(opts.caip2),
  });

  // Chunk into PTBs respecting Sui's per-tx event cap
  const chunks: AssetRef[][] = [];
  for (let i = 0; i < sweepableAssets.length; i += MAX_ASSETS_PER_SUI_PTB) {
    chunks.push(sweepableAssets.slice(i, i + MAX_ASSETS_PER_SUI_PTB));
  }

  const builtChunks: Array<{
    readonly payload: SuiUnsignedSweepPayload;
    readonly summaryAssets: readonly SweepAssetSummary[];
    readonly destination: string;
  }> = [];

  for (const chunk of chunks) {
    const unsigned = await buildSuiSweep(decoded, anchor, chunk, {
      sender: senderStr,
      reader: grpcReader,
    });
    const payload = unsigned.payload as SuiUnsignedSweepPayload;
    if (payload.sweepCoinsCalls === 0 && payload.sweepBalanceCalls === 0) {
      continue;
    }
    const sim = await simulateSuiSweep(unsigned, grpcReader.client);
    if (!sim.ok) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.SIMULATION_FAILED,
        `Sui sweep simulation failed: ${sim.error}`,
      );
    }
    builtChunks.push({
      payload,
      summaryAssets: unsigned.summary.assets,
      destination: unsigned.summary.destination,
    });
  }

  if (builtChunks.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.NOTHING_TO_SWEEP,
      'Nothing to sweep after inspecting live Sui coin objects and address balances',
    );
  }

  const allSummaryAssets = builtChunks.flatMap((c) => c.summaryAssets);
  const destination = builtChunks[0]?.destination ?? '';

  if (opts.printUnsigned) {
    const base64List: string[] = [];
    for (const chunk of builtChunks) {
      const txBytes = await chunk.payload.transaction.build({ client: grpcReader.client });
      base64List.push(Buffer.from(txBytes).toString('base64'));
    }
    return {
      family: 'sui',
      destination,
      assets: allSummaryAssets,
      unsignedBase64: base64List,
    };
  }

  if (!opts.yes) {
    const previewLines = [
      `Destination: ${destination}`,
      ...allSummaryAssets.map(
        (a) =>
          `  ${a.asset.caip19}: total=${a.amount.toString(10)} merchant=${a.merchant.toString(10)} fee=${a.fee.toString(10)}`,
      ),
    ];
    const approved = await opts.confirm(previewLines.join('\n'));
    if (!approved) {
      return {
        family: 'sui',
        destination,
        assets: allSummaryAssets,
        aborted: true,
      };
    }
  }

  if (signer === undefined) {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Sui signing keypair unavailable');
  }

  const txHashes: string[] = [];
  for (const chunk of builtChunks) {
    try {
      const res = await grpcReader.client.signAndExecuteTransaction({
        signer,
        transaction: chunk.payload.transaction,
        include: { effects: true },
      });
      if (res.$kind === 'FailedTransaction') {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.TX_FAILED,
          `Sui sweep transaction failed: ${res.FailedTransaction.status.error?.message ?? 'unknown error'}`,
        );
      }
      await grpcReader.client.waitForTransaction({ digest: res.Transaction.digest });
      txHashes.push(res.Transaction.digest);
    } catch (err) {
      if (err instanceof RecoverCliError) throw err;
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.TX_FAILED,
        `Failed to execute Sui sweep PTB: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    family: 'sui',
    destination,
    assets: allSummaryAssets,
    txHashes,
    ...(txHashes[0] !== undefined ? { txHash: txHashes[0] } : {}),
  };
}
