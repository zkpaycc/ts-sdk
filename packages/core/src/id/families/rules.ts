import { isAllZero } from '../../bytes.js';
import { IdError, type IdErrorCode } from '../../errors.js';

/**
 * Names the Sui networks: from the chain identifier in lowercase hex, such as `35834a8a`, to the
 * CAIP-2 id, such as `sui:mainnet`. Nothing in the identifier says which network it is, so the
 * caller has to know. `@zkpay/registry` exports the map as `SUI_NETWORK_REF_MAP`.
 */
export type SuiNetworkRefMap = Readonly<Record<string, string>>;

/** What one field of a payment id can hold. */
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
  /** SLIP-44 number of the network's own coin. */
  readonly slip44: number;
  readonly toCaip2: (networkRef: Uint8Array, suiRefMap?: SuiNetworkRefMap) => string | undefined;
  /** Takes what follows the colon of a CAIP-2 id. */
  readonly fromCaip2: (reference: string, suiRefMap?: SuiNetworkRefMap) => Uint8Array | undefined;
  /** What follows the slash of a CAIP-19 id, such as `erc20:0x...`. */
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
