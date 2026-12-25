import { familyNameByCode, type FamilyName, type KnownFamilyName } from './codes.js';
import { eip155 } from './eip155.js';
import { near } from './near.js';
import type { FamilyRules } from './rules.js';
import { solana } from './solana.js';
import { sui } from './sui.js';
import { tron } from './tron.js';
import { tvm } from './tvm.js';

const RULES: ReadonlyMap<FamilyName | undefined, FamilyRules> = new Map(
  Object.entries({ eip155, tron, solana, tvm, sui, near } satisfies Record<
    KnownFamilyName,
    FamilyRules
  >),
);

/** Takes a name or a code. `undefined` for a family without fixed encodings. */
export function familyRules(family: FamilyName | number): FamilyRules | undefined {
  return RULES.get(typeof family === 'number' ? familyNameByCode(family) : family);
}
