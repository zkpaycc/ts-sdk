import { bytesToHex, bytesToUtf8Strict, hexToBytes } from '../../bytes.js';
import { isCanonicalSuiStructTag } from './move-type.js';
import {
  fieldRule,
  nonZeroOfLength,
  ofLength,
  type FamilyRules,
  type SuiNetworkRefMap,
} from './rules.js';

const NATIVE_COIN_TYPE = `0x${'2'.padStart(64, '0')}::sui::SUI`;

function isTokenType(asset: Uint8Array): boolean {
  const coinType = bytesToUtf8Strict(asset) ?? '';
  return coinType !== NATIVE_COIN_TYPE && isCanonicalSuiStructTag(coinType);
}

function toCaip2(networkRef: Uint8Array, suiRefMap: SuiNetworkRefMap = {}): string | undefined {
  const identifier = bytesToHex(networkRef);
  return suiRefMap[identifier] ?? suiRefMap[`0x${identifier}`];
}

function fromCaip2(reference: string, suiRefMap: SuiNetworkRefMap = {}): Uint8Array | undefined {
  const entry = Object.entries(suiRefMap).find(([, caip2]) => caip2 === `sui:${reference}`);
  return entry === undefined ? undefined : hexToBytes(entry[0]);
}

export const sui: FamilyRules = {
  networkRef: fieldRule(
    'F-sui-1',
    'ID_NETWORK',
    'sui network ref must be the 4-byte chain identifier',
    ofLength(4),
  ),
  schemes: {
    1: {
      anchor: fieldRule(
        'F-sui-2',
        'ID_ANCHOR',
        'sui/1 anchor must be the 32-byte Registry object ID',
        ofLength(32),
      ),
      destination: fieldRule(
        'F-sui-3',
        'ID_DESTINATION',
        'sui/1 destination must be a non-zero 32-byte Sui address',
        nonZeroOfLength(32),
      ),
      asset: fieldRule(
        'F-sui-4',
        'ID_TERM_VALUE',
        'sui/1 asset term must be a canonical UTF-8 Move struct tag matching normalizeStructTag, and not native SUI',
        isTokenType,
      ),
    },
  },
  slip44: 784,
  toCaip2,
  fromCaip2,
  tokenToCaip19: (asset) => `coin:${encodeURIComponent(bytesToUtf8Strict(asset) ?? '')}`,
};
