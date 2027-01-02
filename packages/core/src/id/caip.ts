import { FAMILY_CODES, type FamilyName, type KnownFamilyName } from './families/codes.js';
import { familyRules } from './families/index.js';
import type { NetworkRefMap } from './families/rules.js';

export interface ParsedCaip2 {
  readonly family: KnownFamilyName;
  readonly familyCode: number;
  readonly networkRef: Uint8Array;
}

export interface ParsedCaip10 {
  readonly family: string;
  readonly reference: string;
  readonly chain: string;
  readonly address: string;
}

export interface ParsedCaip19 {
  readonly chain: string;
  readonly family: string;
  readonly reference: string;
  readonly namespace: string;
  readonly assetRef: string;
}

const CAIP10_RE = /^([^:]+):([^:]+):(.+)$/;
const CAIP19_RE = /^([^:]+):([^/]+)\/([^:]+):(.+)$/;

export function parseCaip10(value: string): ParsedCaip10 | null {
  const match = CAIP10_RE.exec(value);
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return null;
  const [, family, reference, address] = match;
  return { family, reference, chain: `${family}:${reference}`, address };
}

export function parseCaip19(value: string): ParsedCaip19 | null {
  const match = CAIP19_RE.exec(value);
  if (
    match?.[1] === undefined ||
    match[2] === undefined ||
    match[3] === undefined ||
    match[4] === undefined
  ) {
    return null;
  }
  const [, family, reference, namespace, assetRef] = match;
  return { chain: `${family}:${reference}`, family, reference, namespace, assetRef };
}

/** Case-insensitive only for EVM (`eip155:` or 20-byte `0x...`) unless explicitly overridden. */
export function sameCaipId(a: string, b: string, caseSensitive?: boolean): boolean {
  if (caseSensitive === true) return a === b;
  if (caseSensitive === false) return a.toLowerCase() === b.toLowerCase();
  const isEvm =
    a.startsWith('eip155:') ||
    b.startsWith('eip155:') ||
    /^0x[0-9a-fA-F]{40}$/.test(a) ||
    /^0x[0-9a-fA-F]{40}$/.test(b);
  return isEvm ? a.toLowerCase() === b.toLowerCase() : a === b;
}

export function toCaip2(
  family: FamilyName | number,
  networkRef: Uint8Array,
  refMap?: NetworkRefMap,
): string | undefined {
  const rules = familyRules(family);
  return rules?.networkRef.accepts(networkRef) === true
    ? rules.toCaip2(networkRef, refMap)
    : undefined;
}

/** `undefined` for Solana, whose CAIP-2 id holds only a part of the genesis hash. */
export function fromCaip2(caip2: string, refMap?: NetworkRefMap): ParsedCaip2 | undefined {
  const colon = caip2.indexOf(':');
  const family = caip2.slice(0, Math.max(colon, 0));
  const rules = familyRules(family);
  const networkRef = rules?.fromCaip2(caip2.slice(colon + 1), refMap);
  if (networkRef === undefined || rules?.networkRef.accepts(networkRef) !== true) return undefined;
  const known = family as KnownFamilyName;
  return { family: known, familyCode: FAMILY_CODES[known], networkRef };
}

export function toCaip10(
  family: FamilyName | number,
  networkRef: Uint8Array,
  address: string,
  refMap?: NetworkRefMap,
): string | undefined {
  const caip2 = toCaip2(family, networkRef, refMap);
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
  refMap?: NetworkRefMap,
): string | undefined {
  const rules = familyRules(family);
  const caip2 = toCaip2(family, networkRef, refMap);
  if (rules === undefined || caip2 === undefined) return undefined;
  if (assetTerm === undefined) return `${caip2}/slip44:${String(rules.slip44)}`;
  const isAsset = Object.values(rules.schemes).some(({ asset }) => asset.accepts(assetTerm));
  return isAsset ? `${caip2}/${rules.tokenToCaip19(assetTerm)}` : undefined;
}
