import data from '../snapshot.json' with { type: 'json' };
import specRef from '../spec-ref.json' with { type: 'json' };
import { deepFreeze } from './freeze.js';
import type { Snapshot } from './types.gen.js';

export const BUNDLED_SNAPSHOT: Snapshot = deepFreeze(data as unknown as Snapshot);

/** The SHA-256 of `@zkpay/registry/snapshot.json`, in lowercase hex. */
export const SNAPSHOT_SHA256: string = specRef.sha256;

/** The release of `zkpaycc/spec` that the registry data comes from. */
export const SPEC_REF: Readonly<{ tag: string; commit: string }> = Object.freeze({
  tag: specRef.tag,
  commit: specRef.commit,
});
