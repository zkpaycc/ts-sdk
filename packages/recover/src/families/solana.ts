import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Blockhash,
  type KeyPairSigner,
} from '@solana/kit';
import type {
  AssetRef,
  Balance,
  DecodedId,
  SweepAssetSummary,
  VerifiedAnchor,
} from '@zkpay/core';
import {
  buildSweep as buildSolanaSweep,
  simulateSweep as simulateSolanaSweep,
  type SolanaSweepAssetInput,
  type SolanaUnsignedSweepPayload,
} from '@zkpay/family-solana/sweep';
import { RECOVER_EXIT_CODES, RecoverCliError } from '../exit-codes.js';
import {
  loadSecretFromSource,
  parseSolanaKey,
  type KeySource,
  type LoadSecretOptions,
} from '../keys.js';

export const SOLANA_NOT_DEPLOYED_MESSAGE =
  'The solana/1 program is not deployed on this cluster. Only the program-id keypair can deploy it to that address, and the owner destroys that keypair once the mainnet and devnet deployments are verified and frozen (D-112), so no other cluster will receive it.';

// Valid base58 placeholder fee payer used only for `--print-unsigned` when `--sender` is omitted
const DUMMY_SOLANA_SENDER = '11111111111111111111111111111111';

interface JsonRpcResponse<T> {
  readonly result?: T;
  readonly error?: { readonly code: number; readonly message: string };
}

async function solanaJsonRpc<T>(
  rpcUrl: string,
  method: string,
  params: readonly unknown[],
): Promise<T> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${String(res.status)} on ${method}`);
  }
  const body = (await res.json()) as JsonRpcResponse<T>;
  if (body.error !== undefined) {
    throw new Error(`Solana RPC ${method} error (${String(body.error.code)}): ${body.error.message}`);
  }
  if (body.result === undefined) {
    throw new Error(`Solana RPC ${method} returned empty result`);
  }
  return body.result;
}

async function waitForSolanaSignature(rpcUrl: string, sig: string, timeoutMs = 45_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await solanaJsonRpc<{
      readonly value: readonly ({
        readonly err: unknown;
        readonly confirmationStatus?: string;
      } | null)[];
    }>(rpcUrl, 'getSignatureStatuses', [[sig], { searchTransactionHistory: true }]);
    const status = res.value[0];
    if (status !== null && status !== undefined) {
      if (status.err !== null) {
        throw new RecoverCliError(
          RECOVER_EXIT_CODES.TX_FAILED,
          `Solana transaction ${sig} failed on chain: ${JSON.stringify(status.err)}`,
        );
      }
      if (
        status.confirmationStatus === 'confirmed' ||
        status.confirmationStatus === 'finalized'
      ) {
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  throw new RecoverCliError(
    RECOVER_EXIT_CODES.TX_FAILED,
    `Timed out waiting for Solana transaction confirmation (signature: ${sig})`,
  );
}

export interface SolanaSweepResult {
  readonly family: 'solana';
  readonly destination: string;
  readonly assets: readonly SweepAssetSummary[];
  readonly unsignedBase64?: string;
  readonly txHash?: string;
  readonly aborted?: boolean;
}

export interface SweepSolanaOptions extends LoadSecretOptions {
  readonly keySource?: KeySource;
  readonly sender?: string;
  readonly printUnsigned: boolean;
  readonly yes: boolean;
  readonly confirm: (summaryText: string) => Promise<boolean>;
}

/**
 * Simulates, previews, optionally prints an unsigned base64 v0 transaction, and executes a
 * `solana/1` sweep (`SDK-13`, `D-89`, `D-165`).
 */
export async function sweepSolana(
  decoded: DecodedId,
  anchor: VerifiedAnchor,
  balances: readonly Balance[],
  rpcUrl: string,
  opts: SweepSolanaOptions,
): Promise<SolanaSweepResult> {
  const sweepable = balances.filter((b) => b.amount > 1n);
  if (sweepable.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.NOTHING_TO_SWEEP,
      'Nothing to sweep: all checked Solana balances are <= 1 atomic unit',
    );
  }

  let signer: KeyPairSigner | undefined;
  let senderStr: string;
  if (opts.printUnsigned) {
    senderStr = opts.sender ?? DUMMY_SOLANA_SENDER;
  } else {
    if (opts.keySource === undefined) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        'Missing required --key <source> (file:<path>, env:<VAR>, or prompt). Or pass --print-unsigned for offline signing.',
      );
    }
    const secret = await loadSecretFromSource(opts.keySource, opts);
    signer = await parseSolanaKey(secret);
    senderStr = signer.address;
  }

  const latest = await solanaJsonRpc<{
    readonly value: {
      readonly blockhash: string;
      readonly lastValidBlockHeight: number | string;
    };
  }>(rpcUrl, 'getLatestBlockhash', [{ commitment: 'confirmed' }]);

  const lifetime = {
    blockhash: latest.value.blockhash as Blockhash,
    lastValidBlockHeight: BigInt(latest.value.lastValidBlockHeight),
  };

  const assets: AssetRef[] = sweepable.map((b) => b.asset);
  const assetDetails: SolanaSweepAssetInput[] = sweepable.map((b) => ({
    asset: b.asset,
    amount: b.amount,
  }));

  const unsigned = buildSolanaSweep(decoded, anchor, assets, {
    sender: senderStr,
    recentBlockhash: lifetime,
    assetDetails,
    ...(signer !== undefined ? { sweeperSigner: signer } : {}),
  });

  const payload = unsigned.payload as SolanaUnsignedSweepPayload;
  if (payload.v0Message === undefined) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.SIMULATION_FAILED,
      'Solana sweep builder did not produce a v0 transaction message',
    );
  }

  const compiledUnsigned = compileTransaction(payload.v0Message);
  const unsignedBase64 = getBase64EncodedWireTransaction(compiledUnsigned);

  const sim = await simulateSolanaSweep(unsignedBase64, {
    simulateTransaction: (encodedBase64Tx, config) =>
      solanaJsonRpc(rpcUrl, 'simulateTransaction', [encodedBase64Tx, config]),
  });
  if (!sim.ok) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.SIMULATION_FAILED,
      `Solana sweep simulation failed: ${JSON.stringify(sim.err)}${
        sim.logs.length > 0 ? `\nLogs:\n${sim.logs.join('\n')}` : ''
      }`,
    );
  }

  if (opts.printUnsigned) {
    return {
      family: 'solana',
      destination: unsigned.summary.destination,
      assets: unsigned.summary.assets,
      unsignedBase64,
    };
  }

  if (!opts.yes) {
    const previewLines = [
      `Destination: ${unsigned.summary.destination}`,
      ...unsigned.summary.assets.map(
        (a) =>
          `  ${a.asset.caip19}: total=${a.amount.toString(10)} merchant=${a.merchant.toString(10)} fee=${a.fee.toString(10)}`,
      ),
    ];
    const approved = await opts.confirm(previewLines.join('\n'));
    if (!approved) {
      return {
        family: 'solana',
        destination: unsigned.summary.destination,
        assets: unsigned.summary.assets,
        aborted: true,
      };
    }
  }

  if (signer === undefined) {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Solana signing keypair unavailable');
  }

  const signableMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayerSigner(signer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(lifetime, tx),
    (tx) => appendTransactionMessageInstructions(payload.instructions, tx),
  );
  const signedTx = await signTransactionMessageWithSigners(signableMessage);
  const signedBase64 = getBase64EncodedWireTransaction(signedTx);
  const expectedSig = getSignatureFromTransaction(signedTx);

  let sentSig: string;
  try {
    sentSig = await solanaJsonRpc<string>(rpcUrl, 'sendTransaction', [
      signedBase64,
      { encoding: 'base64', preflightCommitment: 'confirmed' },
    ]);
  } catch (err) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Failed to send Solana sweep transaction: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  await waitForSolanaSignature(rpcUrl, sentSig || expectedSig);

  return {
    family: 'solana',
    destination: unsigned.summary.destination,
    assets: unsigned.summary.assets,
    txHash: sentSig || expectedSig,
  };
}
