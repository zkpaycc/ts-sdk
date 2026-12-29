import data from '../public-rpcs.json' with { type: 'json' };
import { deepFreeze } from './freeze.js';

const urlsByNetwork = new Map(Object.entries<readonly string[]>(deepFreeze(data).networks));

/** `SNAPSHOT_SHA256` does not cover these, so that a dead one can be replaced. */
export function getPublicRpcs(caip2: string): readonly string[] {
  return urlsByNetwork.get(caip2) ?? [];
}
