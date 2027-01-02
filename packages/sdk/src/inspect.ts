import {
  UnsupportedAnchorError,
  decodeId,
  digest,
  digestHex,
  paymentRef,
  toCaip19,
  type AnyFamilyAdapter,
  type AssetRef,
  type DecodedId,
  type Deposit,
} from '@zkpay/core';
import { DEFAULT_ENDPOINTS, type Network, type Snapshot } from '@zkpay/registry';
import { anchorOfPayment } from './anchors.js';
import { adapterOn, createChains, mergeAdapters, type Chains } from './chains.js';
import { toCheckoutUrl } from './payment-ids.js';
import { parseBaseUrl } from './urls.js';

export interface InspectPaymentIdOptions {
  readonly snapshot?: Snapshot | undefined;
  readonly adapters?: readonly AnyFamilyAdapter[] | undefined;
  readonly checkoutOrigin?: string | undefined;
}

export interface InspectedPaymentAsset extends AssetRef {
  readonly symbol?: string | undefined;
}

export interface InspectedPaymentId {
  readonly id: string;
  readonly digest: string;
  readonly ref: string;
  readonly family: string;
  readonly scheme: string;
  readonly network: Network;
  readonly anchor: string;
  readonly destination: string;
  readonly deposit: Deposit;
  readonly asset: InspectedPaymentAsset | undefined;
  readonly amount: bigint | undefined;
  readonly quoteExpiry: bigint | undefined;
  readonly checkoutUrl: string;
  readonly payable: boolean;
  readonly decoded: DecodedId;
}

export async function inspectPaymentIdOn(
  chains: Chains,
  id: string,
  checkoutOrigin: string = DEFAULT_ENDPOINTS.pay,
): Promise<InspectedPaymentId> {
  const normalizedId = id.trim().toLowerCase();
  const decoded = decodeId(normalizedId);
  const { fields, terms, payload } = decoded;
  const adapter = chains.adapters.forId(decoded);
  const network = chains.registry.getNetworkByRef(adapter.family, fields.networkRef);
  if (network === undefined) {
    throw new UnsupportedAnchorError(
      `The registry has no ${adapter.family} network for this payment id`,
      'network-mismatch',
    );
  }
  const resolvedAdapter = adapterOn(chains, network);
  const anchor = anchorOfPayment(chains, network, resolvedAdapter, fields.scheme, fields.anchor);
  if (anchor === undefined) {
    throw new UnsupportedAnchorError(
      `zkpay has no matching ${resolvedAdapter.family}/${String(fields.scheme)} contract on ${network.name}`,
      'anchor-mismatch',
    );
  }
  const deposit = await resolvedAdapter.deriveDeposit(decoded, anchor);
  const caip19 = toCaip19(
    fields.family,
    fields.networkRef,
    terms.asset,
    chains.registry.getNetworkRefMap(),
  );
  const listed = caip19 === undefined ? undefined : chains.registry.getAsset(caip19);
  const asset: InspectedPaymentAsset | undefined =
    caip19 === undefined
      ? undefined
      : {
          caip19,
          raw: terms.asset ?? null,
          decimals: listed?.decimals,
          ...(listed === undefined ? {} : { symbol: listed.symbol }),
        };
  const digestBytes = digest(payload);
  return {
    id: normalizedId,
    digest: digestHex(payload),
    ref: paymentRef(digestBytes),
    family: resolvedAdapter.family,
    scheme: `${resolvedAdapter.family}/${String(fields.scheme)}`,
    network,
    anchor: resolvedAdapter.formatAddress(fields.anchor, fields.networkRef),
    destination: resolvedAdapter.formatAddress(fields.destination, fields.networkRef),
    deposit,
    asset,
    amount: terms.amount,
    quoteExpiry: terms.quoteExpiry,
    checkoutUrl: toCheckoutUrl(checkoutOrigin, normalizedId),
    payable: decoded.payable,
    decoded,
  };
}

export async function inspectPaymentId(
  id: string,
  options: InspectPaymentIdOptions = {},
): Promise<InspectedPaymentId> {
  const chains = createChains(options.snapshot, mergeAdapters(options.adapters));
  const checkoutOrigin =
    options.checkoutOrigin === undefined
      ? DEFAULT_ENDPOINTS.pay
      : parseBaseUrl('checkoutOrigin', options.checkoutOrigin);
  return inspectPaymentIdOn(chains, id, checkoutOrigin);
}
