import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  decodeId,
  encodeId,
  type AssetRef,
  type DecodedId,
  type Deposit,
  type VerifiedAnchor,
} from '@zkpay/core';
import { encodeMinimalUint } from '@zkpay/core/bytes';
import {
  eip155Adapter,
  formatEip55Address,
  parseEip55Address,
  schemeConstants,
} from '../../src/evm/index.js';

export const MERCHANT = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const DEFAULT_CHAIN = 31_337n;

export interface EvmIdOptions {
  readonly chainId?: bigint;
  readonly destination?: string;
  readonly nonce?: Uint8Array;
  readonly asset?: Uint8Array;
  readonly amount?: bigint;
  readonly scheme?: number;
  readonly anchor?: Uint8Array;
}

export function makeEvmId({
  chainId = DEFAULT_CHAIN,
  destination = MERCHANT,
  nonce = new Uint8Array(16).fill(0x2a),
  asset,
  amount,
  scheme = 1,
  anchor = schemeConstants().factoryBytes,
}: EvmIdOptions = {}): DecodedId {
  const text = encodeId({
    family: FAMILY_CODES.eip155,
    scheme,
    networkRef: encodeMinimalUint(chainId),
    anchor,
    destination: parseEip55Address(destination),
    nonce,
    terms: [
      ...(asset === undefined ? [] : [{ tag: CORE_TERM_TAGS.asset, value: asset }]),
      ...(amount === undefined
        ? []
        : [{ tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(amount) }]),
    ],
  });
  return decodeId(text);
}

export interface EvmPayment {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly deposit: Deposit;
}

export async function makeEvmPayment(options?: EvmIdOptions): Promise<EvmPayment> {
  const id = makeEvmId(options);
  const check = await eip155Adapter.checkAnchor(id);
  if (check.status !== 'verified') throw new Error(`The anchor is ${check.status}`);
  return { id, anchor: check.anchor, deposit: await eip155Adapter.deriveDeposit(id, check.anchor) };
}

export function nativeAsset(chainId = DEFAULT_CHAIN): AssetRef {
  return { caip19: `eip155:${String(chainId)}/slip44:60`, raw: null, decimals: 18 };
}

export function tokenAsset(token: string, chainId = DEFAULT_CHAIN): AssetRef {
  const raw = parseEip55Address(token);
  const caip19 = `eip155:${String(chainId)}/erc20:${formatEip55Address(raw)}`;
  return { caip19, raw, decimals: 6 };
}
