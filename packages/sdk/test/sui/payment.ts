import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  decodeId,
  encodeId,
  type AssetRef,
  type DecodedId,
  type Deposit,
  type SuiReader,
  type VerifiedAnchor,
} from '@zkpay/core';
import { encodeMinimalUint, hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { parseSuiAddress, suiAdapter } from '../../src/sui/index.js';
import { CONTRACT } from './publish.js';

export const TESTNET_REF = hexToBytes('4c78adac');
export const MAINNET_REF = hexToBytes('35834a8a');
export const { packageId: PACKAGE_ID, rootId: ROOT_ID, registryId: REGISTRY_ID } = CONTRACT;
export const MERCHANT = `0x${'5e'.repeat(32)}`;
export const USDC_TYPE =
  '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';

export interface SuiIdOptions {
  readonly networkRef?: Uint8Array;
  readonly scheme?: number;
  readonly registry?: string;
  readonly destination?: string;
  readonly coinType?: string;
  readonly amount?: bigint;
}

export function makeSuiId({
  networkRef = TESTNET_REF,
  scheme = 1,
  registry = REGISTRY_ID,
  destination = MERCHANT,
  coinType,
  amount,
}: SuiIdOptions = {}): DecodedId {
  const text = encodeId({
    family: FAMILY_CODES.sui,
    scheme,
    networkRef,
    anchor: parseSuiAddress(registry),
    destination: parseSuiAddress(destination),
    nonce: new Uint8Array(16).fill(0x42),
    terms: [
      ...(coinType === undefined
        ? []
        : [{ tag: CORE_TERM_TAGS.asset, value: utf8ToBytes(coinType) }]),
      ...(amount === undefined
        ? []
        : [{ tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(amount) }]),
    ],
  });
  return decodeId(text);
}

export interface SuiPayment {
  readonly id: DecodedId;
  readonly anchor: VerifiedAnchor;
  readonly deposit: Deposit;
}

export async function makeSuiPayment(
  reader: SuiReader,
  options?: SuiIdOptions,
): Promise<SuiPayment> {
  const id = makeSuiId(options);
  const check = await suiAdapter.checkAnchor(id, { reader });
  if (check.status !== 'verified') {
    throw new Error(`The anchor is ${check.status}: ${check.reason}`);
  }
  return { id, anchor: check.anchor, deposit: await suiAdapter.deriveDeposit(id, check.anchor) };
}

export const SUI: AssetRef = { caip19: 'sui:testnet/slip44:784', raw: null, decimals: 9 };

export function coinAsset(coinType: string): AssetRef {
  return {
    caip19: `sui:testnet/coin:${encodeURIComponent(coinType)}`,
    raw: utf8ToBytes(coinType),
    decimals: 6,
  };
}
