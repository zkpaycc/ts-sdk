import {
  digest,
  digestHex,
  paymentRef,
  toCaip19,
  toCaip2,
  type DecodedId,
} from '@zkpay/core';
import { SUI_NETWORK_REF_MAP, type Network, type Snapshot } from '@zkpay/registry';
import { SdkConfigError } from './errors.js';

/** What a payment id fixes, spelled as the API spells it. */
export interface PaymentTerms {
  readonly digest: string;
  readonly ref: string;
  readonly network: string | undefined;
  readonly asset: string | undefined;
  readonly amount: string | null;
}

export function termsOf({ fields, terms, payload }: DecodedId): PaymentTerms {
  return {
    digest: digestHex(payload),
    ref: paymentRef(digest(payload)),
    network: toCaip2(fields.family, fields.networkRef, SUI_NETWORK_REF_MAP),
    asset: toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP),
    amount: terms.amount?.toString() ?? null,
  };
}

function normalizeCaip19(asset: string): string {
  return /^eip155:[0-9]+\/erc20:0x[0-9a-fA-F]{40}$/.test(asset) ? asset.toLowerCase() : asset;
}

/** EVM token addresses come with or without checksum capitals. */
export function isSameAssetId(a: string, b: string): boolean {
  return normalizeCaip19(a) === normalizeCaip19(b);
}

export function unknownAssetError(
  asset: string,
  snapshot: Snapshot,
  network?: Network,
): SdkConfigError {
  const listed = snapshot.assets.filter((a) => network === undefined || a.network === network.caip2);
  const symbols = [...new Set(listed.map((a) => a.symbol))].join(', ');
  const where = network !== undefined ? ` on ${network.name}` : '';
  return new SdkConfigError(`Unknown asset "${asset}"${where}. Use one of: ${symbols}`);
}
