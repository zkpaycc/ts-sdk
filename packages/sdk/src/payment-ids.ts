import {
  CORE_TERM_TAGS,
  decodeId,
  digest,
  digestHex,
  encodeId,
  paymentRef,
  randomNonce,
  type AnyFamilyAdapter,
  type Deposit,
  type Term,
  type VerifiedAnchor,
} from '@zkpay/core';
import { assertOptions, type OptionNames } from '@zkpay/core/adapter-internal';
import { encodeMinimalUint } from '@zkpay/core/bytes';
import { DEFAULT_ENDPOINTS, type Snapshot } from '@zkpay/registry';
import { toAtomicAmount, type AmountInput } from './amounts.js';
import { anchorForNewPayment } from './anchors.js';
import { resolveAsset, type AssetInput } from './assets.js';
import { adapterOn, createChains, type Chains } from './chains.js';
import { resolveNetwork, type NetworkInput } from './networks.js';
import { toUnixSeconds } from './quote-expiry.js';
import { parseBaseUrl } from './urls.js';

export const DEFAULT_CHECKOUT_ORIGIN = DEFAULT_ENDPOINTS.pay;

export interface MintParams {
  readonly network: NetworkInput;
  readonly asset: AssetInput;
  /**
   * In the asset's smallest unit: 25 USDC is `'25000000'` on Base, but `'25000000000000000000'` on
   * BNB Smart Chain, where USDC has 18 decimals. Leave it out to accept any amount.
   */
  readonly amount?: AmountInput;
  /** When the price stops being valid. A number is in Unix seconds. */
  readonly quoteExpiry?: Date | number;
}

export interface MintContext {
  /** An exchange deposit address works only if the exchange needs no memo or tag. */
  readonly destination: string | Uint8Array;
  readonly snapshot?: Snapshot;
  readonly adapters?: readonly AnyFamilyAdapter[];
  readonly checkoutOrigin?: string;
  readonly anchor?: VerifiedAnchor;
}

export interface MintedId {
  readonly id: string;
  readonly digest: string;
  readonly ref: string;
  readonly deposit: Deposit;
  readonly checkoutUrl: string;
}

export const MINT_OPTIONS: OptionNames<MintParams> = {
  network: true,
  asset: true,
  amount: true,
  quoteExpiry: true,
};

const CONTEXT_OPTIONS: OptionNames<MintContext> = {
  destination: true,
  snapshot: true,
  adapters: true,
  checkoutOrigin: true,
  anchor: true,
};

export interface MintTarget {
  readonly destination: string | Uint8Array;
  readonly checkoutOrigin: string;
  readonly anchor?: VerifiedAnchor | undefined;
}

function toTerms(
  asset: Uint8Array | null,
  { amount, quoteExpiry }: Pick<MintParams, 'amount' | 'quoteExpiry'>,
): readonly Term[] {
  const { asset: assetTag, amount: amountTag, quoteExpiry: expiryTag } = CORE_TERM_TAGS;
  return [
    ...(asset === null ? [] : [{ tag: assetTag, value: asset }]),
    ...(amount === undefined
      ? []
      : [{ tag: amountTag, value: encodeMinimalUint(toAtomicAmount(amount)) }]),
    ...(quoteExpiry === undefined
      ? []
      : [{ tag: expiryTag, value: encodeMinimalUint(BigInt(toUnixSeconds(quoteExpiry))) }]),
  ];
}

export function toCheckoutUrl(checkoutOrigin: string, id: string): string {
  return `${checkoutOrigin}/p/${id}`;
}

export async function mintOn(
  chains: Chains,
  params: MintParams,
  target: MintTarget,
): Promise<MintedId> {
  const network = resolveNetwork(chains.registry, params.network);
  const adapter = adapterOn(chains, network);
  const anchor = anchorForNewPayment(chains, network, adapter, target.anchor);
  const { raw } = resolveAsset(params.asset, network, chains.registry, adapter);
  const { destination } = target;
  const id = encodeId({
    family: adapter.code,
    scheme: anchor.scheme,
    networkRef: anchor.network,
    anchor: anchor.anchor,
    destination: typeof destination === 'string' ? adapter.parseAddress(destination) : destination,
    nonce: randomNonce(),
    terms: toTerms(raw, params),
  });
  const decoded = decodeId(id);
  return {
    id,
    digest: digestHex(decoded.payload),
    ref: paymentRef(digest(decoded.payload)),
    deposit: await adapter.deriveDeposit(decoded, anchor),
    checkoutUrl: toCheckoutUrl(target.checkoutOrigin, id),
  };
}

export async function mintId(params: MintParams, context: MintContext): Promise<MintedId> {
  assertOptions('mintId', params, MINT_OPTIONS);
  assertOptions('mintId', context, CONTEXT_OPTIONS);
  const { destination, snapshot, adapters, checkoutOrigin = DEFAULT_CHECKOUT_ORIGIN, anchor } =
    context;
  return mintOn(createChains(snapshot, adapters), params, {
    destination,
    checkoutOrigin: parseBaseUrl('checkoutOrigin', checkoutOrigin),
    anchor,
  });
}
