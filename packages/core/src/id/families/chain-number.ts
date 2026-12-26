import { decodeMinimalUint, encodeMinimalUint, isValidMinimalNonZeroUint } from '../../bytes.js';
import { fieldRule, type FamilyRules } from './rules.js';

/** 2^256 has 78 digits. */
const CHAIN_NUMBER = /^[1-9][0-9]{0,77}$/;

/** The network rules of the families that number their chains. */
export function chainNumberRules(
  family: 'eip155' | 'tron',
): Pick<FamilyRules, 'networkRef' | 'toCaip2' | 'fromCaip2'> {
  return {
    networkRef: fieldRule(
      `F-${family}-1`,
      'ID_NETWORK',
      `${family} network ref must be a minimal non-zero big-endian uint of 1..32 bytes`,
      (bytes) => isValidMinimalNonZeroUint(bytes, 1, 32),
    ),
    toCaip2: (networkRef) => `${family}:${String(decodeMinimalUint(networkRef))}`,
    fromCaip2: (reference) =>
      CHAIN_NUMBER.test(reference) ? encodeMinimalUint(BigInt(reference)) : undefined,
  };
}
