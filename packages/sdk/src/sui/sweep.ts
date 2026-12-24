import type { SuiGrpcClient } from '@mysten/sui/grpc';
import { Transaction } from '@mysten/sui/transactions';
import {
  type AssetRef,
  type DecodedId,
  type SuiCoinObject,
  type SuiReader,
  type SweepAssetSummary,
  type SweepOptions,
  type UnsignedSweep,
  type VerifiedAnchor,
  UnsupportedAnchorError,
  digest,
} from '@zkpay/core';
import { assertVerifiedAnchorForId } from '@zkpay/core/adapter-internal';
import { decodeSuiAssetCoinType } from './crypto.js';
import {
  FAMILY_SUI_FAMILY,
  SUI_NATIVE_COIN_TYPE,
  formatSuiAddress,
  normalizeSuiAddress,
  schemeConstants,
  suiAdapter,
} from './index.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

export interface SuiSweepOptions extends SweepOptions {
  /** Optional reader to discover coin objects and settled address balances for PTB assembly & summary. */
  readonly reader?: SuiReader;
  /** Optional package ID override (defaults to `anchor.constants.packageId`). */
  readonly packageId?: string;
  /** Optional pre-fetched coin objects keyed by `asset.caip19`. */
  readonly coinsByAsset?: Readonly<Record<string, readonly SuiCoinObject[]>>;
  /** Optional pre-fetched settled address balances keyed by `asset.caip19`. */
  readonly addressBalancesByAsset?: Readonly<Record<string, bigint>>;
  /** When true, always appends `sweep_balance<T>` even if local read sees <= 1 (testing/probing). */
  readonly includeEmptyBalanceCall?: boolean;
}

export interface SuiUnsignedSweepPayload {
  readonly transaction: Transaction;
  readonly packageId: string;
  readonly registryId: string;
  readonly sweepCoinsCalls: number;
  readonly sweepBalanceCalls: number;
}

/**
 * Exact `sui/1` 50-bps ceil fee math matching `zkpay::deposit::fee_ceil` and `D-139` / `D-166`:
 * `amount <= 1n` -> clean no-op (`merchant = 0n, fee = 0n`);
 * `amount > 1n` -> `fee = amount / 200n + (amount % 200n === 0n ? 0n : 1n)`, `merchant = amount - fee`.
 */
export function computeSuiFee(amount: bigint): { readonly merchant: bigint; readonly fee: bigint } {
  if (amount < 0n) {
    throw new RangeError('Amount must be non-negative');
  }
  if (amount <= 1n) {
    return { merchant: 0n, fee: 0n };
  }
  const fee = amount / 200n + (amount % 200n === 0n ? 0n : 1n);
  return { merchant: amount - fee, fee };
}

/**
 * Builds an unsigned `sui/1` Programmable Transaction Block (`Transaction`) sweeping both coin objects
 * (`sweep_coins<T>`) and full settled address balances (`sweep_balance<T>` with `&AccumulatorRoot` `0xacc`,
 * `D-132`), passing `&FreezeList` (`0xcf`, `D-157`) to each call (`SDK-07`, `D-166`). Never signs.
 */
export async function buildSweep(
  id: DecodedId,
  anchor: VerifiedAnchor,
  assets: readonly AssetRef[],
  opts: SuiSweepOptions,
): Promise<UnsignedSweep> {
  assertVerifiedAnchorForId(id, anchor, FAMILY_SUI_FAMILY);

  const constants = schemeConstants();
  const rawPkgId = opts.packageId ?? anchor.constants['packageId'];
  if (typeof rawPkgId !== 'string' || rawPkgId.length === 0) {
    throw new UnsupportedAnchorError(
      'VerifiedAnchor missing packageId constant for sui/1 sweep PTB',
      'anchor-mismatch',
    );
  }
  const packageId = normalizeSuiAddress(rawPkgId);
  const registryId = formatSuiAddress(anchor.anchor);
  const destination = formatSuiAddress(id.fields.destination);
  const sender = formatSuiAddress(suiAdapter.parseAddress(opts.sender));
  const idDigest = digest(id.payload);
  const digestBytes = Array.from(idDigest);

  const deposit = await suiAdapter.deriveDeposit(id, anchor);
  const tx = new Transaction();
  tx.setSender(sender);

  const rawGasBudget = opts.feeLimits?.['gasBudget'];
  if (typeof rawGasBudget === 'bigint' || typeof rawGasBudget === 'number') {
    tx.setGasBudget(rawGasBudget);
  }

  let sweepCoinsCalls = 0;
  let sweepBalanceCalls = 0;
  const summaryAssets: SweepAssetSummary[] = [];

  for (const asset of assets) {
    const coinType = asset.raw === null ? SUI_NATIVE_COIN_TYPE : decodeSuiAssetCoinType(asset.raw);

    let coins: readonly SuiCoinObject[] = opts.coinsByAsset?.[asset.caip19] ?? [];
    let addressBalance: bigint = opts.addressBalancesByAsset?.[asset.caip19] ?? 0n;

    if (opts.reader !== undefined) {
      if (opts.coinsByAsset?.[asset.caip19] === undefined) {
        coins = await opts.reader.listCoins(deposit.address, coinType);
      }
      if (opts.addressBalancesByAsset?.[asset.caip19] === undefined) {
        const bal = await opts.reader.getBalance(deposit.address, coinType);
        addressBalance = bal.addressBalance;
      }
    }

    let coinsTotal = 0n;
    for (const c of coins) {
      coinsTotal += c.balance;
    }

    if (coins.length > 0 && coinsTotal > 1n) {
      const receivingElements = coins.map((c) =>
        tx.receivingRef({
          objectId: c.coinObjectId,
          version: c.version,
          digest: c.digest,
        }),
      );
      const receivingVec = tx.makeMoveVec({
        type: `0x2::transfer::Receiving<0x2::coin::Coin<${coinType}>>`,
        elements: receivingElements,
      });
      tx.moveCall({
        target: `${packageId}::${constants.registryModule}::sweep_coins`,
        typeArguments: [coinType],
        arguments: [
          tx.object(registryId),
          tx.object(constants.freezeListObjectId),
          tx.pure.address(destination),
          tx.pure.vector('u8', digestBytes),
          receivingVec,
        ],
      });
      sweepCoinsCalls += 1;
    }

    if (addressBalance > 1n || opts.includeEmptyBalanceCall === true) {
      tx.moveCall({
        target: `${packageId}::${constants.registryModule}::sweep_balance`,
        typeArguments: [coinType],
        arguments: [
          tx.object(registryId),
          tx.object(constants.freezeListObjectId),
          tx.object(constants.accumulatorRootObjectId),
          tx.pure.address(destination),
          tx.pure.vector('u8', digestBytes),
        ],
      });
      sweepBalanceCalls += 1;
    }

    // Coin-object sweep and address-balance sweep are independent legs (D-28, D-166)
    const coinFee = computeSuiFee(coinsTotal);
    const balFee = computeSuiFee(addressBalance);
    summaryAssets.push({
      asset,
      amount: coinsTotal + addressBalance,
      merchant: coinFee.merchant + balFee.merchant,
      fee: coinFee.fee + balFee.fee,
    });
  }

  const payload: SuiUnsignedSweepPayload = {
    transaction: tx,
    packageId,
    registryId,
    sweepCoinsCalls,
    sweepBalanceCalls,
  };

  return {
    family: FAMILY_SUI_FAMILY,
    payload,
    summary: {
      destination,
      assets: summaryAssets,
    },
  };
}

/**
 * Builds a single-transaction immutable publish PTB (`publish` + `0x2::package::make_immutable`)
 * from the committed `sui/1` Move module bytes (`04-contracts/sui.md` "Immutable publish").
 * Publishing creates no Registry: once the package is on chain, run {@link buildCreateRegistryTx}.
 */
export function buildImmutablePublishTx(sender: string): Transaction {
  const tx = new Transaction();
  tx.setSender(formatSuiAddress(suiAdapter.parseAddress(sender)));
  const [upgradeCap] = tx.publish({
    modules: [...SUI_1_SCHEME.modulesBase64],
    dependencies: [...SUI_1_SCHEME.dependencies],
  });
  if (upgradeCap === undefined) {
    throw new Error('Transaction.publish did not return UpgradeCap result');
  }
  tx.moveCall({
    target: '0x2::package::make_immutable',
    arguments: [upgradeCap],
  });
  return tx;
}

/**
 * Builds the transaction that creates the shared `Registry` of a published `sui/1` package, with the
 * scheme treasury. A transaction can only call a package that is already on chain, so this cannot be
 * part of the publish.
 */
export function buildCreateRegistryTx(sender: string, packageId: string): Transaction {
  const { registryModule, treasury } = SUI_1_SCHEME;
  const tx = new Transaction();
  tx.setSender(formatSuiAddress(suiAdapter.parseAddress(sender)));
  tx.moveCall({
    target: `${formatSuiAddress(suiAdapter.parseAddress(packageId))}::${registryModule}::create_registry`,
    arguments: [tx.pure.address(treasury)],
  });
  return tx;
}

/**
 * Simulates an unsigned `sui/1` sweep PTB via a `@mysten/sui` `SuiGrpcClient` (`SDK-07`).
 */
export async function simulateSweep(
  unsignedSweep: UnsignedSweep,
  client: SuiGrpcClient,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  const payload = unsignedSweep.payload as SuiUnsignedSweepPayload;
  try {
    const res = await client.simulateTransaction({
      transaction: payload.transaction,
      include: { effects: true },
    });
    if (res.$kind === 'FailedTransaction') {
      return { ok: false, error: res.FailedTransaction.status.error?.message ?? 'simulation failed' };
    }
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
