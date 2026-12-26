import {
  ZkpayError,
  decodeId,
  toCaip19,
  type AnchorCheck,
  type AnyFamilyAdapter,
  type AssetRef,
  type Balance,
  type DecodedId,
  type Deposit,
} from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import type { Network, RegistryClient } from '@zkpay/registry';
import { resolveAsset, type AssetInput } from './assets.js';
import { SdkConfigError } from './errors.js';
import type { Merchant } from './merchant.js';
import { toNetworkInput } from './networks.js';
import { assertOptions } from './options.js';

export interface ReadDepositOptions {
  /** Defaults to every asset that zkpay lists on the network. The payment's own is always read. */
  readonly assets?: readonly AssetInput[];
}

export interface ReadDepositResult {
  readonly deposit: Deposit;
  readonly anchor: AnchorCheck;
  readonly balances: readonly Balance[];
}

function isSameToken(a: Uint8Array | null, b: Uint8Array | null): boolean {
  return a === null || b === null ? a === b : bytesEqual(a, b);
}

function ownAsset({ fields, terms }: DecodedId, network: Network, registry: RegistryClient): AssetRef {
  const caip19 = toCaip19(
    fields.family,
    fields.networkRef,
    terms.asset,
    registry.getSuiNetworkRefMap(),
  );
  if (caip19 === undefined) {
    throw new SdkConfigError(`Name the token of this payment on ${network.name} in assets`);
  }
  return { caip19, raw: terms.asset ?? null, decimals: registry.getAsset(caip19)?.decimals };
}

function assetsToRead(
  decoded: DecodedId,
  network: Network,
  adapter: AnyFamilyAdapter,
  registry: RegistryClient,
  requested: readonly AssetInput[] | undefined,
): readonly AssetRef[] {
  const listed = registry.getSnapshot().assets.filter((asset) => asset.network === network.caip2);
  const assets: AssetRef[] = [];
  const isRead = (raw: Uint8Array | null): boolean =>
    assets.some((asset) => isSameToken(asset.raw, raw));
  for (const input of requested ?? listed.map(({ id }) => id)) {
    const asset = resolveAsset(input, network, registry, adapter);
    if (!isRead(asset.raw)) assets.push(asset);
  }
  if (!isRead(decoded.terms.asset ?? null)) assets.push(ownAsset(decoded, network, registry));
  return assets;
}

/** Reads what a payment's address holds from the chain, after it checked the contract there. */
export async function readDeposit(
  { chains, readers }: Merchant,
  id: string,
  options: ReadDepositOptions = {},
): Promise<ReadDepositResult> {
  assertOptions('readDeposit', options, { assets: true });
  const { registry, adapters } = chains;
  const decoded = decodeId(id);
  const adapter = adapters.forId(decoded);
  const network = registry.getNetworkByRef(adapter.family, decoded.fields.networkRef);
  if (network === undefined) {
    throw new SdkConfigError('This payment is on a network that zkpay does not list');
  }
  const reader = readers.readerOn(network, adapter);
  if (reader === undefined) {
    throw new SdkConfigError(
      `No RPC for ${network.name}. Set rpcs['${toNetworkInput(network)}'] in createZkpay`,
    );
  }
  const assets = assetsToRead(decoded, network, adapter, registry, options.assets);

  const anchor = await adapter.checkAnchor(decoded, { reader });
  if (anchor.status === 'unchecked') {
    throw new ZkpayError('ANCHOR_NOT_VERIFIED', 'The contract of this payment could not be read', {
      cause: anchor.cause,
    });
  }
  if (anchor.status === 'unsupported') {
    throw new ZkpayError(
      'ANCHOR_NOT_VERIFIED',
      `This payment does not go through a zkpay contract (${anchor.reason})`,
    );
  }
  const deposit = await adapter.deriveDeposit(decoded, anchor.anchor);
  return { deposit, anchor, balances: await adapter.readBalances(deposit, assets, reader) };
}
