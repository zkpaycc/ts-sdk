import { FAMILY_CODES, type FamilyName, type KnownFamilyName } from './families/codes.js';
import { familyRules } from './families/index.js';
import type { SuiNetworkRefMap } from './families/rules.js';

export interface ParsedCaip2 {
  readonly family: KnownFamilyName;
  readonly familyCode: number;
  readonly networkRef: Uint8Array;
}

/**
 * Writes a network as its CAIP-2 id. `undefined` for a network that has none or that nobody knows,
 * and for Sui without `suiRefMap`.
 */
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

/**
 * Reads the network of a CAIP-2 id. `undefined` for Solana, whose id holds only a part of the
 * genesis hash: look that network up in `@zkpay/registry`.
 */
export function fromCaip2(caip2: string, suiRefMap?: SuiNetworkRefMap): ParsedCaip2 | undefined {
  const colon = caip2.indexOf(':');
  const family = caip2.slice(0, Math.max(colon, 0));
  const rules = familyRules(family);
  const networkRef = rules?.fromCaip2(caip2.slice(colon + 1), suiRefMap);
  if (networkRef === undefined || rules?.networkRef.accepts(networkRef) !== true) return undefined;
  const known = family as KnownFamilyName;
  return { family: known, familyCode: FAMILY_CODES[known], networkRef };
}

/** Writes an address as its CAIP-10 id. `undefined` whenever `toCaip2` is. */
export function toCaip10(
  family: FamilyName | number,
  networkRef: Uint8Array,
  address: string,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const caip2 = toCaip2(family, networkRef, suiRefMap);
  return caip2 === undefined || address === '' ? undefined : `${caip2}:${address}`;
}

/**
 * Writes an asset as its CAIP-19 id. Without `assetTerm` it is the network's own coin. `undefined`
 * whenever `toCaip2` is, and for bytes that name no asset of this family.
 */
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
