import { sha256 } from '@noble/hashes/sha2.js';
import { base58, createBase58check } from '@scure/base';
import {
  bytesToHex,
  bytesToUtf8Strict,
  decodeMinimalUint,
  encodeMinimalUint,
  hexToBytes,
  isValidMinimalNonZeroUint,
  utf8ToBytes,
} from '../bytes.js';
import {
  FAMILY_CODES_BY_NAME,
  FAMILY_NAMES_BY_CODE,
  type FamilyName,
  type KnownFamilyName,
} from './types.js';

const base58check = createBase58check(sha256);

/**
 * Caller-supplied lookup map from lowercase 8-hex Sui chain identifier (e.g. `"35834a8a"`)
 * to its CAIP-2 string (e.g. `"sui:mainnet"`). `@zkpay/core` holds ZERO hardcoded Sui tables;
 * `@zkpay/registry` supplies this map (`D-170`, `ID-07`).
 */
export type SuiNetworkRefMap = Readonly<Record<string, string>>;

const NATIVE_SLIP44_BY_FAMILY: Readonly<Record<KnownFamilyName, string>> = {
  eip155: 'slip44:60',
  tron: 'slip44:195',
  solana: 'slip44:501',
  tvm: 'slip44:607',
  sui: 'slip44:784',
  near: 'slip44:397',
};

function resolveKnownFamily(family: FamilyName | number): KnownFamilyName | undefined {
  if (typeof family === 'number') {
    return FAMILY_NAMES_BY_CODE[family];
  }
  if (family in FAMILY_CODES_BY_NAME) {
    return family as KnownFamilyName;
  }
  return undefined;
}

/**
 * Maps `(family, networkRef)` to its CAIP-2 string (or `undefined` when unknown, e.g. an unmapped Sui ref).
 */
export function toCaip2(
  family: FamilyName | number,
  networkRef: Uint8Array,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const name = resolveKnownFamily(family);
  if (name === undefined) return undefined;

  if (name === 'eip155') {
    if (!isValidMinimalNonZeroUint(networkRef, 1, 32)) return undefined;
    return `eip155:${decodeMinimalUint(networkRef).toString(10)}`;
  }

  if (name === 'tron') {
    if (!isValidMinimalNonZeroUint(networkRef, 1, 32)) return undefined;
    return `tron:${decodeMinimalUint(networkRef).toString(10)}`;
  }

  if (name === 'solana') {
    if (networkRef.length !== 32) return undefined;
    return `solana:${base58.encode(networkRef).slice(0, 32)}`;
  }

  if (name === 'tvm') {
    if (networkRef.length !== 4) return undefined;
    const view = new DataView(networkRef.buffer, networkRef.byteOffset, networkRef.byteLength);
    return `tvm:${String(view.getInt32(0, false))}`;
  }

  if (name === 'sui') {
    if (networkRef.length !== 4 || suiRefMap === undefined) return undefined;
    const hex = bytesToHex(networkRef);
    return suiRefMap[hex] ?? suiRefMap[`0x${hex}`];
  }

  // name === 'near'
  const decoded = bytesToUtf8Strict(networkRef);
  if (decoded === null || !/^[a-z0-9-]{1,32}$/.test(decoded)) return undefined;
  return `near:${decoded}`;
}

export interface ParsedCaip2 {
  readonly family: KnownFamilyName;
  readonly familyCode: number;
  readonly networkRef: Uint8Array;
}

/**
 * Reverse-maps a CAIP-2 string into `(family, familyCode, networkRef)` where lossless.
 * Note: Solana CAIP-2 truncates the genesis hash to 32 base58 chars and therefore cannot recover
 * the full 32-byte genesis hash from CAIP-2 alone (use the registry for Solana).
 */
export function fromCaip2(
  caip2: string,
  suiRefMap?: SuiNetworkRefMap,
): ParsedCaip2 | undefined {
  const colonIdx = caip2.indexOf(':');
  if (colonIdx <= 0 || colonIdx === caip2.length - 1) return undefined;
  const ns = caip2.slice(0, colonIdx);
  const ref = caip2.slice(colonIdx + 1);

  if (ns === 'eip155') {
    if (!/^[1-9][0-9]*$/.test(ref)) return undefined;
    const networkRef = encodeMinimalUint(BigInt(ref));
    if (networkRef.length > 32) return undefined;
    return { family: 'eip155', familyCode: FAMILY_CODES_BY_NAME.eip155, networkRef };
  }

  if (ns === 'tron') {
    if (!/^[1-9][0-9]*$/.test(ref)) return undefined;
    const networkRef = encodeMinimalUint(BigInt(ref));
    if (networkRef.length > 32) return undefined;
    return { family: 'tron', familyCode: FAMILY_CODES_BY_NAME.tron, networkRef };
  }

  if (ns === 'tvm') {
    if (!/^-?[0-9]+$/.test(ref)) return undefined;
    const num = Number.parseInt(ref, 10);
    if (!Number.isInteger(num) || num < -2147483648 || num > 2147483647) return undefined;
    const networkRef = new Uint8Array(4);
    new DataView(networkRef.buffer).setInt32(0, num, false);
    return { family: 'tvm', familyCode: FAMILY_CODES_BY_NAME.tvm, networkRef };
  }

  if (ns === 'sui') {
    if (suiRefMap === undefined) return undefined;
    for (const [hexKey, mappedCaip2] of Object.entries(suiRefMap)) {
      if (mappedCaip2 === caip2) {
        const bytes = hexToBytes(hexKey);
        if (bytes.length === 4) {
          return { family: 'sui', familyCode: FAMILY_CODES_BY_NAME.sui, networkRef: bytes };
        }
      }
    }
    return undefined;
  }

  if (ns === 'near') {
    if (!/^[a-z0-9-]{1,32}$/.test(ref)) return undefined;
    return { family: 'near', familyCode: FAMILY_CODES_BY_NAME.near, networkRef: utf8ToBytes(ref) };
  }

  return undefined;
}

/** Builds a CAIP-10 account identifier (`<CAIP-2>:<displayAddress>`). */
export function toCaip10(
  family: FamilyName | number,
  networkRef: Uint8Array,
  address: string,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const caip2 = toCaip2(family, networkRef, suiRefMap);
  if (caip2 === undefined || address.length === 0) return undefined;
  return `${caip2}:${address}`;
}

/**
 * Maps `(family, networkRef, assetTerm | undefined)` to CAIP-19 or documented zkpay spelling (`ID-07`).
 */
export function toCaip19(
  family: FamilyName | number,
  networkRef: Uint8Array,
  assetTerm: Uint8Array | undefined,
  suiRefMap?: SuiNetworkRefMap,
): string | undefined {
  const name = resolveKnownFamily(family);
  if (name === undefined) return undefined;
  const caip2 = toCaip2(name, networkRef, suiRefMap);
  if (caip2 === undefined) return undefined;

  if (assetTerm === undefined) {
    return `${caip2}/${NATIVE_SLIP44_BY_FAMILY[name]}`;
  }

  if (name === 'eip155') {
    if (assetTerm.length !== 20) return undefined;
    return `${caip2}/erc20:0x${bytesToHex(assetTerm)}`;
  }

  if (name === 'tron') {
    if (assetTerm.length === 20) {
      const payload21 = new Uint8Array(21);
      payload21[0] = 0x41;
      payload21.set(assetTerm, 1);
      return `${caip2}/trc20:${base58check.encode(payload21)}`;
    }
    if (assetTerm.length >= 2 && assetTerm.length <= 9 && assetTerm[0] === 0x10) {
      const id = decodeMinimalUint(assetTerm.subarray(1));
      return `${caip2}/trc10:${id.toString(10)}`;
    }
    return undefined;
  }

  if (name === 'solana') {
    if (assetTerm.length !== 33) return undefined;
    const mint = base58.encode(assetTerm.subarray(1));
    return `${caip2}/token:${mint}`;
  }

  if (name === 'tvm') {
    if (assetTerm.length !== 32) return undefined;
    return `${caip2}/jetton:0:${bytesToHex(assetTerm)}`;
  }

  if (name === 'sui') {
    const coinType = bytesToUtf8Strict(assetTerm);
    if (coinType === null || coinType.length === 0) return undefined;
    return `${caip2}/coin:${encodeURIComponent(coinType)}`;
  }

  // name === 'near'
  const tokenAccount = bytesToUtf8Strict(assetTerm);
  if (tokenAccount === null || tokenAccount.length === 0) return undefined;
  return `${caip2}/nep141:${tokenAccount}`;
}
