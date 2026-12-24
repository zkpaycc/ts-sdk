import {
  digest,
  type AssetRef,
  type DecodedId,
  type Eip155Reader,
  type SweepAssetSummary,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
} from '@zkpay/core';
import { assertVerifiedAnchorForId } from '@zkpay/core/adapter-internal';
import { encodeFunctionData, type Address, type Hex } from 'viem';
import { ZKPAY_DEPOSIT_FACTORY_ABI } from './abi.js';
import { ZERO_ADDRESS_HEX, bytesToHex, formatEip55Address, hexToBytes } from './crypto.js';
import { FAMILY_EVM_FAMILY, eip155Adapter, schemeConstants } from './index.js';
import {
  EIP155_1_CONTRACTS_COMMIT,
  EIP155_1_FACTORY_INITCODE,
} from './schemes/eip155-1.initcode.gen.js';

export { ZKPAY_DEPOSIT_FACTORY_ABI, EIP155_1_CONTRACTS_COMMIT, EIP155_1_FACTORY_INITCODE };

export interface EvmUnsignedSweepPayload {
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
  readonly from: Address;
  readonly gasLimit?: bigint;
}

export interface EvmSweepOptions extends SweepOptions {
  /** Optional reader to pre-read live deposit balances for the preview `summary`. */
  readonly reader?: Eip155Reader;
  /** Optional caller-supplied pre-read atomic balances (keyed by `asset.caip19`) to avoid a duplicate read. */
  readonly balances?: Readonly<Record<string, bigint>>;
}

/**
 * Exact `eip155/1` 50-bps ceil fee math (`04-contracts/README.md` "Fee math", `D-28`):
 * `amount <= 1n` -> skipped (`merchant = 0n, fee = 0n`);
 * `amount > 1n` -> `fee = amount / 200n + (amount % 200n === 0n ? 0n : 1n)`, `merchant = amount - fee`.
 */
export function computeEip155Fee(amount: bigint): { readonly merchant: bigint; readonly fee: bigint } {
  if (amount < 0n) {
    throw new RangeError('Amount must be non-negative');
  }
  if (amount <= 1n) {
    return { merchant: 0n, fee: 0n };
  }
  const fee = amount / 200n + (amount % 200n === 0n ? 0n : 1n);
  return { merchant: amount - fee, fee };
}

function assetToEvmAddress(asset: AssetRef): Address {
  if (asset.raw === null) {
    return ZERO_ADDRESS_HEX;
  }
  return formatEip55Address(asset.raw) as Address;
}

/**
 * Builds an unsigned `eip155/1` `sweep` (or `sweepMany` when `opts.batch` is non-empty) transaction
 * request using `viem` `encodeFunctionData`, plus a human preview summary computed with the scheme's
 * 50-bps ceil fee rule (`SDK-03`). Never signs transactions.
 */
export async function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  opts: EvmSweepOptions,
): Promise<UnsignedSweep> {
  assertVerifiedAnchorForId(id, anchor, FAMILY_EVM_FAMILY);

  const factoryAddress = formatEip55Address(anchor.anchor) as Address;
  const destination = formatEip55Address(id.fields.destination) as Address;
  const idDigestHex = bytesToHex(digest(id.payload)) as Hex;
  const senderAddress = formatEip55Address(eip155Adapter.parseAddress(opts.sender)) as Address;

  let data: Hex;
  const summaryAssets: SweepAssetSummary[] = [];

  if (opts.batch !== undefined && opts.batch.length > 0) {
    const items = opts.batch.map((item) => {
      assertVerifiedAnchorForId(item.id, item.anchor, FAMILY_EVM_FAMILY);
      return {
        destination: formatEip55Address(item.id.fields.destination) as Address,
        digest: bytesToHex(digest(item.id.payload)) as Hex,
        assets: item.assets.map((a) => assetToEvmAddress(a)),
      };
    });
    data = encodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'sweepMany',
      args: [items],
    });
  } else {
    data = encodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'sweep',
      args: [destination, idDigestHex, assets.map((a) => assetToEvmAddress(a))],
    });
  }

  // Populate preview summary from caller balances or optional reader.
  let balanceByCaip19: Readonly<Record<string, bigint>> = opts.balances ?? {};
  if (opts.balances === undefined && opts.reader !== undefined && assets.length > 0) {
    const deposit = await eip155Adapter.deriveDeposit(id, anchor);
    const read = await eip155Adapter.readBalances(deposit, assets, opts.reader);
    const map: Record<string, bigint> = {};
    for (const b of read) {
      map[b.asset.caip19] = b.amount;
    }
    balanceByCaip19 = map;
  }

  for (const asset of assets) {
    const amount = balanceByCaip19[asset.caip19] ?? 0n;
    const { merchant, fee } = computeEip155Fee(amount);
    summaryAssets.push({ asset, amount, merchant, fee });
  }

  const rawGasLimit = opts.feeLimits?.['gasLimit'];
  const gasLimit =
    typeof rawGasLimit === 'bigint'
      ? rawGasLimit
      : typeof rawGasLimit === 'number'
        ? BigInt(rawGasLimit)
        : undefined;

  const payload: EvmUnsignedSweepPayload = {
    to: factoryAddress,
    data,
    value: 0n,
    from: senderAddress,
    ...(gasLimit !== undefined ? { gasLimit } : {}),
  };

  return {
    family: FAMILY_EVM_FAMILY,
    payload,
    summary: {
      destination,
      assets: summaryAssets,
    },
  };
}

/**
 * Builds the single-transaction Nick's proxy deployment calldata (`SALT_FACTORY || factory.initcode`)
 * to deploy `ZkpayDepositFactory` (and its constructor-deployed `ZkpayDeposit` implementation) on any
 * EVM chain where Nick's proxy is present (`D-163`, `SDK-03`).
 */
export function buildDeployFactoryTx(sender: string): EvmUnsignedSweepPayload {
  const c = schemeConstants();
  const from = formatEip55Address(eip155Adapter.parseAddress(sender)) as Address;
  const data = `${c.saltFactory}${EIP155_1_FACTORY_INITCODE.slice(2)}` as Hex;
  return {
    to: c.nickProxy as Address,
    data,
    value: 0n,
    from,
  };
}

/**
 * Simulates an unsigned `eip155/1` sweep via `eth_call` on the caller's `Eip155Reader` (`SDK-03`).
 */
export async function simulateSweep(
  unsignedSweep: UnsignedSweep,
  reader: Eip155Reader,
): Promise<{ readonly ok: true; readonly returnData: Uint8Array } | { readonly ok: false; readonly error: string }> {
  const payload = unsignedSweep.payload as EvmUnsignedSweepPayload;
  try {
    const returnData = await reader.call({
      to: payload.to,
      data: hexToBytes(payload.data),
    });
    return { ok: true, returnData };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
