import { normalizeSuiAddress } from './address.js';
import { normalizeSuiCoinType } from './coin-type.js';

export interface SuiBalanceChange {
  readonly address: string;
  readonly coinType: string;
  readonly amount: bigint;
}

function deltaKey(address: string, coinType: string): string {
  return `${normalizeSuiAddress(address)}|${normalizeSuiCoinType(coinType)}`;
}

/**
 * Removes unreceivable party-object (`CONSENSUS_ADDRESS`) coin deltas from `balanceChanges`.
 * A coin that only changed between normal and party ownership is absent from `balanceChanges`,
 * so its negated delta is added explicitly.
 */
export function subtractSuiPartyCoinDeltas(
  changes: readonly SuiBalanceChange[],
  partyDeltas: ReadonlyMap<string, bigint> | undefined,
): SuiBalanceChange[] {
  if (partyDeltas === undefined || partyDeltas.size === 0) return [...changes];
  const remaining = new Map(partyDeltas);
  const adjusted: SuiBalanceChange[] = [];
  for (const change of changes) {
    const key = deltaKey(change.address, change.coinType);
    const partyDelta = remaining.get(key) ?? 0n;
    remaining.delete(key);
    const amount = change.amount - partyDelta;
    if (amount !== 0n) {
      adjusted.push({ ...change, amount });
    }
  }
  for (const [key, partyDelta] of remaining) {
    if (partyDelta === 0n) continue;
    const sep = key.indexOf('|');
    adjusted.push({
      address: key.slice(0, sep),
      coinType: key.slice(sep + 1),
      amount: -partyDelta,
    });
  }
  return adjusted;
}
