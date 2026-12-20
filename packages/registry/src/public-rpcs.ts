import { BUNDLED_PUBLIC_RPCS } from './public-rpcs.gen.js';
import type { PublicRpcs } from './types.gen.js';

export type { PublicRpcs };

/**
 * Keyless public fallback RPC URLs per CAIP-2 network (`D-170`).
 * Intentionally excluded from `SNAPSHOT_SHA256` so public fallback hosts can rotate independently.
 * Always keep custom RPC overrides open for callers.
 */
export const PUBLIC_RPCS: Readonly<Record<string, readonly string[]>> = Object.freeze(
  Object.fromEntries(
    Object.entries(BUNDLED_PUBLIC_RPCS.networks)
      .filter((entry): entry is [string, [string, ...string[]]] => entry[1] !== undefined)
      .map(([k, urls]) => [k, Object.freeze([...urls])]),
  ),
);

export const PUBLIC_RPCS_UPDATED_AT: string | undefined = BUNDLED_PUBLIC_RPCS.updatedAt;

/** Returns keyless public fallback RPC URLs for `caip2`, or an empty array when unknown. Never throws. */
export function getPublicRpcs(caip2: string): readonly string[] {
  if (typeof caip2 !== 'string' || caip2.length === 0) return [];
  return PUBLIC_RPCS[caip2] ?? [];
}
