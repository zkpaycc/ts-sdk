import { FAMILY_CODES, type FamilyName, type KnownFamilyName } from './families/codes.js';
import { familyRules } from './families/index.js';
import type { SuiNetworkRefMap } from './families/rules.js';

export interface ParsedCaip2 {
  readonly family: KnownFamilyName;
  readonly familyCode: number;
  readonly networkRef: Uint8Array;
}

export function toCaip2(
  family: FamilyName | number,
  networkRef: Uint8Array,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const rules = familyRules(family);
  return rules?.networkRef.accepts(networkRef) === true
    ? rules.toCaip2(networkRef, suiRefMap)
    : undefined;
}

/** `undefined` for Solana, whose CAIP-2 id holds only a part of the genesis hash. */
export function fromCaip2(caip2: string, suiRefMap?: SuiNetworkRefMap): ParsedCaip2 | undefined {
  const colon = caip2.indexOf(':');
  const family = caip2.slice(0, Math.max(colon, 0));
  const rules = familyRules(family);
  const networkRef = rules?.fromCaip2(caip2.slice(colon + 1), suiRefMap);
  if (networkRef === undefined || rules?.networkRef.accepts(networkRef) !== true) return undefined;
  const known = family as KnownFamilyName;
  return { family: known, familyCode: FAMILY_CODES[known], networkRef };
}

export function toCaip10(
  family: FamilyName | number,
  networkRef: Uint8Array,
  address: string,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const caip2 = toCaip2(family, networkRef, suiRefMap);
  return caip2 === undefined || address === '' ? undefined : `${caip2}:${address}`;
}

export function nativeAssetId(family: FamilyName | number, caip2: string): string | undefined {
  const rules = familyRules(family);
  return rules === undefined ? undefined : `${caip2}/slip44:${String(rules.slip44)}`;
}

export function toCaip19(
  family: FamilyName | number,
  networkRef: Uint8Array,
  assetTerm: Uint8Array | undefined,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const rules = familyRules(family);
  const caip2 = toCaip2(family, networkRef, suiRefMap);
  if (rules === undefined || caip2 === undefined) return undefined;
  if (assetTerm === undefined) return `${caip2}/slip44:${String(rules.slip44)}`;
  const isAsset = Object.values(rules.schemes).some(({ asset }) => asset.accepts(assetTerm));
  return isAsset ? `${caip2}/${rules.tokenToCaip19(assetTerm)}` : undefined;
}
