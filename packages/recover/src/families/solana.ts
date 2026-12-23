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
  type Instruction,
  type KeyPairSigner,
} from '@solana/kit';
import {
  digestHex,
  type AssetRef,
  type Balance,
  type DecodedId,
  type SolanaReader,
  type SweepAssetSummary,
  type VerifiedAnchor,
} from '@zkpay/core';
import {
  decodeSolanaAssetTerm,
  decodeSolanaTokenAccount,
  parseSolanaAddress,
  parseSolanaLogLines,
  type DecodedPayoutDeferredLog,
} from '@zkpay/family-solana';
import {
  buildSweep as buildSolanaSweep,
  simulateSweep as simulateSolanaSweep,
  type SolanaSweepAssetInput,
  type SolanaUnsignedSweepPayload,
} from '@zkpay/family-solana/sweep';
import type { TokenAssetRef } from '../assets.js';
import { RECOVER_EXIT_CODES, RecoverCliError, type RecoverExitCode } from '../exit-codes.js';
import {
  loadSecretFromSource,
  parseSolanaKey,
  type KeySource,
  type LoadSecretOptions,
} from '../keys.js';

export const SOLANA_NOT_DEPLOYED_MESSAGE =
  'The solana/1 program is not deployed on this cluster. Only the program-id keypair can deploy it to that address, and the owner destroys that keypair once the mainnet and devnet deployments are verified and frozen (D-112), so no other cluster will receive it.';

// Written by the Solana runtime in place of every line past its log size limit
const LOG_TRUNCATED = 'Log truncated';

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

function usageError(message: string): RecoverCliError {
  return new RecoverCliError(RECOVER_EXIT_CODES.USAGE, message);
}

/**
 * Reads the balance of a token account named by the caller, refusing any account that `sweep_token`
 * would reject or silently skip for this deposit.
 */
export async function readDepositTokenAccount(
  tokenAccount: string,
  asset: TokenAssetRef,
  depositAddress: string,
  reader: SolanaReader,
): Promise<Balance> {
  try {
    parseSolanaAddress(tokenAccount);
  } catch (err) {
    throw usageError(
      `Invalid --token-account: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const { tokenProgramId, mint } = decodeSolanaAssetTerm(asset.raw);

  const info = await reader.getAccountInfo(tokenAccount);
  if (info === null) {
    throw usageError(`Token account ${tokenAccount} does not exist`);
  }
  if (info.owner !== tokenProgramId) {
    throw usageError(
      `Account ${tokenAccount} is held by program ${info.owner}, not by the token program ${tokenProgramId}`,
    );
  }
  const decoded = decodeSolanaTokenAccount(info);
  if (decoded === null) {
    throw usageError(`Account ${tokenAccount} is not an initialized token account`);
  }
  if (decoded.mint !== mint) {
    throw usageError(`Token account ${tokenAccount} holds mint ${decoded.mint}, not ${mint}`);
  }
  if (decoded.owner !== depositAddress) {
    throw usageError(
      `Token account ${tokenAccount} is owned by ${decoded.owner}, not by the deposit ${depositAddress}`,
    );
  }
  return { asset, amount: decoded.amount, account: tokenAccount };
}

export interface UnconfirmedAsset {
  readonly asset: AssetRef;
  readonly status: string;
}

interface SweepOutcome {
  readonly swept: readonly SweepAssetSummary[];
  readonly unconfirmed: readonly UnconfirmedAsset[];
}

export function formatUnconfirmed({ asset, status }: UnconfirmedAsset): string {
  return `  ${asset.caip19}: ${status}`;
}

function describeMissingSweep(
  record: DecodedPayoutDeferredLog | undefined,
  logs: readonly string[],
): string {
  if (record !== undefined) {
    return `not swept, payout deferred: ${record.reason}`;
  }
  return logs.includes(LOG_TRUNCATED)
    ? 'unknown, logs truncated: check the deposit balance'
    : 'no Swept record in this transaction: check the deposit balance';
}

/**
 * Reads what a sweep moved from the program's Swept records, because the program also succeeds
 * when it moves nothing. Throws when no asset has one.
 */
function requireSweptAssets(
  logs: readonly string[],
  decoded: DecodedId,
  assets: readonly AssetRef[],
  failure: { readonly exitCode: RecoverExitCode; readonly outcome: string; readonly txHash?: string },
): SweepOutcome {
  const idDigest = `0x${digestHex(decoded.payload)}`;
  const records = parseSolanaLogLines(logs).filter((log) => log.digestHex === idDigest);
  const swept: SweepAssetSummary[] = [];
  const unconfirmed: UnconfirmedAsset[] = [];
  for (const asset of assets) {
    const mint = asset.raw === null ? null : decodeSolanaAssetTerm(asset.raw).mint;
    const record = records.find((log) => (mint === null ? log.isNative : log.mint === mint));
    if (record?.kind === 'swept') {
      const { merchantAmount: merchant, fee } = record;
      swept.push({ asset, amount: merchant + fee, merchant, fee });
    } else {
      unconfirmed.push({ asset, status: describeMissingSweep(record, logs) });
    }
  }
  if (swept.length === 0) {
    throw new RecoverCliError(
      failure.exitCode,
      [`Sweep not confirmed; ${failure.outcome}`, ...unconfirmed.map(formatUnconfirmed)].join('\n'),
      failure.txHash === undefined ? undefined : { txHash: failure.txHash },
    );
  }
  return { swept, unconfirmed };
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

async function fetchTransactionLogs(
  rpcUrl: string,
  sig: string,
  timeoutMs = 45_000,
): Promise<readonly string[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tx = await solanaJsonRpc<{
      readonly meta: { readonly logMessages: readonly string[] | null } | null;
    } | null>(rpcUrl, 'getTransaction', [
      sig,
      { commitment: 'confirmed', encoding: 'base64', maxSupportedTransactionVersion: 0 },
    ]).catch(() => null);
    if (tx !== null) {
      return tx.meta?.logMessages ?? [];
    }
    await new Promise((r) => setTimeout(r, 750));
  }
  return [];
}

async function requireSweptOnChain(
  rpcUrl: string,
  sig: string,
  decoded: DecodedId,
  assets: readonly AssetRef[],
): Promise<SweepOutcome> {
  const logs = await fetchTransactionLogs(rpcUrl, sig);
  if (logs.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Transaction ${sig} landed, but the RPC returned no logs to confirm the sweep. Check the deposit balance before retrying.`,
      { txHash: sig },
    );
  }
  return requireSweptAssets(logs, decoded, assets, {
    exitCode: RECOVER_EXIT_CODES.TX_FAILED,
    outcome: `signature: ${sig}`,
    txHash: sig,
  });
}

async function signAndSend(
  rpcUrl: string,
  signer: KeyPairSigner,
  instructions: readonly Instruction[],
  lifetime: { readonly blockhash: Blockhash; readonly lastValidBlockHeight: bigint },
): Promise<string> {
  const signableMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayerSigner(signer, tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash(lifetime, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx),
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

  const sig = sentSig || expectedSig;
  await waitForSolanaSignature(rpcUrl, sig);
  return sig;
}

export interface SolanaSweepResult {
  readonly family: 'solana';
  readonly destination: string;
  readonly assets: readonly SweepAssetSummary[];
  /** Assets of this sweep without a Swept record. */
  readonly unconfirmed: readonly UnconfirmedAsset[];
  readonly unsignedBase64?: string;
  readonly txHash?: string;
  readonly aborted?: boolean;
}

export interface SweepSolanaOptions extends LoadSecretOptions {
  readonly keySource?: KeySource;
  readonly sender?: string;
  /** Token account to sweep instead of the deposit's associated token account. */
  readonly tokenAccount?: string;
  readonly printUnsigned: boolean;
  readonly yes: boolean;
  readonly confirm: (summaryText: string) => Promise<boolean>;
}

function uniqueAccounts(balances: readonly Balance[]): Balance[] {
  return [...new Map(balances.map((balance) => [balance.account, balance])).values()];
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
  const sweepable = uniqueAccounts(balances).filter((b) => b.amount > 1n);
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
    ...(opts.tokenAccount !== undefined ? { tokenAccount: opts.tokenAccount } : {}),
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

  const expected = requireSweptAssets(sim.logs, decoded, assets, {
    exitCode: RECOVER_EXIT_CODES.SIMULATION_FAILED,
    outcome: 'nothing sent',
  });
  const expectedResult: SolanaSweepResult = {
    family: 'solana',
    destination: unsigned.summary.destination,
    assets: expected.swept,
    unconfirmed: expected.unconfirmed,
  };

  if (opts.printUnsigned) {
    return { ...expectedResult, unsignedBase64 };
  }

  if (!opts.yes) {
    const previewLines = [
      `Destination: ${unsigned.summary.destination}`,
      ...(opts.tokenAccount !== undefined ? [`Token account: ${opts.tokenAccount}`] : []),
      ...expected.swept.map(
        (a) =>
          `  ${a.asset.caip19}: total=${a.amount.toString(10)} merchant=${a.merchant.toString(10)} fee=${a.fee.toString(10)}`,
      ),
      ...expected.unconfirmed.map(formatUnconfirmed),
    ];
    const approved = await opts.confirm(previewLines.join('\n'));
    if (!approved) {
      return { ...expectedResult, aborted: true };
    }
  }

  if (signer === undefined) {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Solana signing keypair unavailable');
  }

  const txHash = await signAndSend(rpcUrl, signer, payload.instructions, lifetime);
  const { swept, unconfirmed } = await requireSweptOnChain(rpcUrl, txHash, decoded, assets);
  return { ...expectedResult, assets: swept, unconfirmed, txHash };
}
