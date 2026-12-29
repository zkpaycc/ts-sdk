import { isAllZero } from '../../bytes.js';
import { IdError, type IdErrorCode } from '../../errors.js';

/** CAIP-2 ids by chain identifier in lowercase hex: `35834a8a` is `sui:mainnet`. */
export type SuiNetworkRefMap = Readonly<Record<string, string>>;

export interface FieldRule {
  readonly id: string;
  readonly code: IdErrorCode;
  readonly requirement: string;
  readonly accepts: (bytes: Uint8Array) => boolean;
}

export interface SchemeRules {
  readonly anchor: FieldRule;
  readonly destination: FieldRule;
  readonly asset: FieldRule;
}

export interface FamilyRules {
  readonly networkRef: FieldRule;
  readonly schemes: Readonly<Record<number, SchemeRules>>;
  readonly slip44: number;
  readonly toCaip2: (networkRef: Uint8Array, suiRefMap?: SuiNetworkRefMap) => string | undefined;
  readonly fromCaip2: (reference: string, suiRefMap?: SuiNetworkRefMap) => Uint8Array | undefined;
  readonly tokenToCaip19: (asset: Uint8Array) => string;
}

export function fieldRule(
  id: string,
  code: IdErrorCode,
  requirement: string,
  accepts: (bytes: Uint8Array) => boolean,
): FieldRule {
  return { id, code, requirement, accepts };
}

export function enforce(rule: FieldRule, bytes: Uint8Array): void {
  if (rule.accepts(bytes)) return;
  throw new IdError(rule.code, `${rule.requirement} (got ${String(bytes.length)} bytes)`, rule.id);
}

export function ofLength(length: number): (bytes: Uint8Array) => boolean {
  return (bytes) => bytes.length === length;
}

export function nonZeroOfLength(length: number): (bytes: Uint8Array) => boolean {
  return (bytes) => bytes.length === length && !isAllZero(bytes);
}
