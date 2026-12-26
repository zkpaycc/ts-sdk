import data from '../public-rpcs.json' with { type: 'json' };
import { deepFreeze } from './freeze.js';

const urlsByNetwork = new Map(Object.entries<readonly string[]>(deepFreeze(data).networks));

/**
 * Public nodes of a network that need no key, for a caller without a node. Empty for a network
 * that has none. `SNAPSHOT_SHA256` does not cover them, so that a dead one can be replaced.
 */
export function getPublicRpcs(caip2: string): readonly string[] {
  return urlsByNetwork.get(caip2) ?? [];
}
