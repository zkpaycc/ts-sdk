import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Hex,
} from 'viem';
import type {
  AssetRef,
  Balance,
  DecodedId,
  Eip155Reader,
  SweepAssetSummary,
  VerifiedAnchor,
} from '@zkpay/core';
import {
  createEip155Reader,
  eip155Adapter,
  schemeConstants as evmSchemeConstants,
} from '@zkpay/family-evm';
import {
  buildDeployFactoryTx,
  buildSweep as buildEvmSweep,
  simulateSweep as simulateEvmSweep,
  type EvmUnsignedSweepPayload,
} from '@zkpay/family-evm/sweep';
import { RECOVER_EXIT_CODES, RecoverCliError } from '../exit-codes.js';
import {
  loadSecretFromSource,
  parseEip155Key,
  type KeySource,
  type LoadSecretOptions,
} from '../keys.js';

export interface EvmDeployAnchorsResult {
  readonly family: 'eip155';
  readonly alreadyDeployed: boolean;
  readonly factory: string;
  readonly implementation: string;
  readonly txHash?: string;
}

export interface EvmSweepResult {
  readonly family: 'eip155';
  readonly destination: string;
  readonly assets: readonly SweepAssetSummary[];
  readonly unsigned?: {
    readonly to: string;
    readonly data: string;
    readonly value: string;
    readonly from: string;
    readonly explorerWriteCall: {
      readonly contract: string;
      readonly functionSignature: string;
      readonly calldata: string;
    };
  };
  readonly txHash?: string;
  readonly aborted?: boolean;
}

const ZERO_SENDER = '0x0000000000000000000000000000000000000001';

function buildDynamicChain(chainId: number, rpcUrl: string) {
  return defineChain({
    id: chainId,
    name: `eip155:${String(chainId)}`,
    nativeCurrency: { name: 'Native', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
  });
}

/**
 * Deploys `eip155/1` `ZkpayDepositFactory` (and its constructor-deployed `ZkpayDeposit`
 * implementation) in one transaction through Nick's deterministic deployer proxy (`D-163`, `SDK-12`),
 * then verifies on-chain code at both expected addresses.
 */
export async function deployEip155Anchors(
  anchor: VerifiedAnchor,
  rpcUrl: string,
  keySource: KeySource,
  io?: LoadSecretOptions,
): Promise<EvmDeployAnchorsResult> {
  const c = evmSchemeConstants();
  const reader = createEip155Reader(rpcUrl);

  const [existingFactoryCode, existingImplCode] = await Promise.all([
    reader.getCode(c.factory),
    reader.getCode(c.implementation),
  ]);
  if (existingFactoryCode.length > 0 && existingImplCode.length > 0) {
    return {
      family: 'eip155',
      alreadyDeployed: true,
      factory: c.factory,
      implementation: c.implementation,
    };
  }

  const nickCode = await reader.getCode(c.nickProxy);
  if (nickCode.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
      `Nick's deterministic deployer proxy (${c.nickProxy}) has no code on this chain; cannot deploy canonical eip155/1 factory`,
    );
  }

  const secret = await loadSecretFromSource(keySource, io);
  const account = parseEip155Key(secret);
  const deployPayload = buildDeployFactoryTx(account.address);

  const probeClient = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await probeClient.getChainId();
  const chain = buildDynamicChain(chainId, rpcUrl);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain, transport: http(rpcUrl) });

  let txHash: Hex;
  try {
    txHash = await walletClient.sendTransaction({
      account,
      to: deployPayload.to,
      data: deployPayload.data,
      value: 0n,
    });
  } catch (err) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Failed to send factory deployment transaction: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== 'success') {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Factory deployment transaction reverted (tx: ${txHash})`,
    );
  }

  // Re-verify both factory and implementation deployed at exact expected anchor addresses
  const expectedFactory = eip155Adapter.formatAddress(anchor.anchor, anchor.network);
  const [factoryCode, implCode] = await Promise.all([
    reader.getCode(expectedFactory),
    reader.getCode(c.implementation),
  ]);
  if (factoryCode.length === 0 || implCode.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Deployment tx ${txHash} succeeded but code is missing at factory (${expectedFactory}) or implementation (${c.implementation})`,
    );
  }

  return {
    family: 'eip155',
    alreadyDeployed: false,
    factory: expectedFactory,
    implementation: c.implementation,
    txHash,
  };
}

export interface SweepEip155Options extends LoadSecretOptions {
  readonly keySource?: KeySource;
  readonly sender?: string;
  readonly printUnsigned: boolean;
  readonly yes: boolean;
  readonly confirm: (summaryText: string) => Promise<boolean>;
  readonly reader?: Eip155Reader;
}

/**
 * Simulates, previews, optionally prints unsigned calldata, and executes an `eip155/1` sweep (`SDK-12`).
 */
export async function sweepEip155(
  decoded: DecodedId,
  anchor: VerifiedAnchor,
  balances: readonly Balance[],
  rpcUrl: string,
  opts: SweepEip155Options,
): Promise<EvmSweepResult> {
  const reader = opts.reader ?? createEip155Reader(rpcUrl);
  const factoryAddress = eip155Adapter.formatAddress(anchor.anchor, anchor.network);

  // Confirm anchors exist on chain before building sweep (06-sdk.md Mermaid flow)
  const factoryCode = await reader.getCode(factoryAddress);
  if (factoryCode.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED,
      `Factory anchor ${factoryAddress} is not yet deployed on this chain. Deploy it in one transaction first:\n  zkpay-recover deploy-anchors <id> --rpc ${rpcUrl} --key <source>`,
    );
  }

  const sweepable = balances.filter((b) => b.amount > 1n);
  if (sweepable.length === 0) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.NOTHING_TO_SWEEP,
      'Nothing to sweep: all checked balances are <= 1 atomic unit',
    );
  }

  let account: ReturnType<typeof parseEip155Key> | undefined;
  let senderAddress: string;
  if (opts.printUnsigned) {
    senderAddress = opts.sender ?? ZERO_SENDER;
  } else {
    if (opts.keySource === undefined) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        'Missing required --key <source> (file:<path>, env:<VAR>, or prompt). Or pass --print-unsigned for offline signing.',
      );
    }
    const secret = await loadSecretFromSource(opts.keySource, opts);
    account = parseEip155Key(secret);
    senderAddress = account.address;
  }

  const assets: AssetRef[] = sweepable.map((b) => b.asset);
  const balanceMap: Record<string, bigint> = {};
  for (const b of sweepable) {
    balanceMap[b.asset.caip19] = b.amount;
  }

  const unsigned = await buildEvmSweep(decoded, anchor, assets, {
    sender: senderAddress,
    balances: balanceMap,
  });

  // Always simulate first (`docs/06-sdk.md` "Rules")
  const sim = await simulateEvmSweep(unsigned, reader);
  if (!sim.ok) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.SIMULATION_FAILED,
      `Sweep simulation failed: ${sim.error}`,
    );
  }

  const payload = unsigned.payload as EvmUnsignedSweepPayload;

  if (opts.printUnsigned) {
    return {
      family: 'eip155',
      destination: unsigned.summary.destination,
      assets: unsigned.summary.assets,
      unsigned: {
        to: payload.to,
        data: payload.data,
        value: payload.value.toString(10),
        from: payload.from,
        explorerWriteCall: {
          contract: payload.to,
          functionSignature: 'sweep(address,bytes32,address[])',
          calldata: payload.data,
        },
      },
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
        family: 'eip155',
        destination: unsigned.summary.destination,
        assets: unsigned.summary.assets,
        aborted: true,
      };
    }
  }

  if (account === undefined) {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Signing account unavailable');
  }

  const probeClient = createPublicClient({ transport: http(rpcUrl) });
  const chainId = await probeClient.getChainId();
  const chain = buildDynamicChain(chainId, rpcUrl);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain, transport: http(rpcUrl) });

  let txHash: Hex;
  try {
    txHash = await walletClient.sendTransaction({
      account,
      to: payload.to,
      data: payload.data,
      value: payload.value,
    });
  } catch (err) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Failed to send sweep transaction: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  if (receipt.status !== 'success') {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.TX_FAILED,
      `Sweep transaction reverted on chain (tx: ${txHash})`,
    );
  }

  return {
    family: 'eip155',
    destination: unsigned.summary.destination,
    assets: unsigned.summary.assets,
    txHash,
  };
}
