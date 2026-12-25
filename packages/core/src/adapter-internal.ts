import type { VerifiedAnchor, VerifiedAnchorFields } from './adapter.js';
import { bytesEqual } from './bytes.js';
import { IdError, UnsupportedAnchorError } from './errors.js';
import { FAMILY_VALIDATORS } from './id/families/index.js';
import type { DecodedId } from './id/types.js';
import { hasVerifiedAnchorBrand, registerVerifiedAnchor } from './verified-anchor-brand.js';

export { parseRpcEndpoint, type RpcEndpoint } from './rpc-endpoint.js';

/**
 * Internal constructor for branded `VerifiedAnchor` witnesses (`SDK-02`).
 * Imported ONLY by the family adapters and `mint.ts` in `@zkpay/sdk` (enforced by ESLint).
 *
 * Clones byte arrays and freezes the returned object so callers cannot mutate verified bytes
 * after issuance. Stops accidental misuse; not a cryptographic security boundary.
 */
export function issueVerifiedAnchor(fields: VerifiedAnchorFields): VerifiedAnchor {
  const frozenConstants = Object.freeze({ ...fields.constants });
  const anchorObj: VerifiedAnchorFields = Object.freeze({
    family: fields.family,
    scheme: fields.scheme,
    anchor: fields.anchor.slice(),
    network: fields.network.slice(),
    source: fields.source,
    constants: frozenConstants,
  });
  registerVerifiedAnchor(anchorObj);
  return anchorObj as VerifiedAnchor;
}

/**
 * Runtime check that `value` was created by `issueVerifiedAnchor` rather than hand-constructed.
 */
export function isVerifiedAnchor(value: unknown): value is VerifiedAnchor {
  return hasVerifiedAnchorBrand(value);
}

/**
 * Shared guard every `FamilyAdapter.deriveDeposit` calls before deriving a deposit address.
 * Verifies:
 * 1. `anchor` carries the runtime `VerifiedAnchor` brand (rejects hand-built objects),
 * 2. `anchor.family` matches `expectedFamily`,
 * 3. `anchor.scheme` matches `id.fields.scheme`,
 * 4. `anchor.network` byte-equals `id.fields.networkRef`,
 * 5. `anchor.anchor` byte-equals `id.fields.anchor`.
 *
 * Throws `UnsupportedAnchorError` on any mismatch.
 */
export function assertVerifiedAnchorForId(
  id: DecodedId,
  anchor: VerifiedAnchor,
  expectedFamily: string,
): void {
  if (!hasVerifiedAnchorBrand(anchor)) {
    throw new UnsupportedAnchorError(
      'Anchor must be created by checkAnchor() or anchorFromRegistry(); hand-built objects are refused',
      'anchor-mismatch',
    );
  }
  if (anchor.family !== expectedFamily) {
    throw new UnsupportedAnchorError(
      `VerifiedAnchor family "${anchor.family}" does not match adapter family "${expectedFamily}"`,
      'anchor-mismatch',
    );
  }
  if (anchor.scheme !== id.fields.scheme) {
    throw new UnsupportedAnchorError(
      `VerifiedAnchor scheme ${String(anchor.scheme)} does not match ID scheme ${String(id.fields.scheme)}`,
      'unknown-scheme',
    );
  }
  if (!bytesEqual(anchor.network, id.fields.networkRef)) {
    throw new UnsupportedAnchorError(
      'VerifiedAnchor network ref does not match ID network ref',
      'network-mismatch',
    );
  }
  if (!bytesEqual(anchor.anchor, id.fields.anchor)) {
    throw new UnsupportedAnchorError(
      'VerifiedAnchor anchor bytes do not match ID anchor bytes',
      'anchor-mismatch',
    );
  }
}

/** Whether a payment id can hold these bytes as its asset. A family core does not know accepts any. */
export function isValidAssetTerm(familyCode: number, asset: Uint8Array): boolean {
  const family = FAMILY_VALIDATORS[familyCode];
  if (family === undefined) return true;
  return Object.values(family.schemes).some(({ validateAsset }) => {
    try {
      validateAsset(asset);
      return true;
    } catch (err) {
      if (err instanceof IdError) return false;
      throw err;
    }
  });
}
