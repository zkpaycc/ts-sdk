import type { VerifiedAnchor, VerifiedAnchorFields } from './adapter.js';
import { bytesEqual } from './bytes.js';
import { UnsupportedAnchorError } from './errors.js';
import { familyRules } from './id/families/index.js';
import { MAX_PAYLOAD_BYTES } from './id/payload.js';
import type { DecodedId } from './id/types.js';

export { parseRpcEndpoint, type RpcEndpoint } from './rpc-endpoint.js';

const verifiedAnchors = new WeakSet<object>();

/**
 * Marks an anchor as verified. Only for code that has verified it: the family adapters and the
 * registry lookup of `@zkpay/sdk`, which ESLint enforces. The result is a frozen copy, so nobody
 * changes the bytes later. This stops mistakes, not an attacker.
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
  verifiedAnchors.add(anchorObj);
  return anchorObj as VerifiedAnchor;
}

/** Whether `issueVerifiedAnchor` made this object. */
export function isVerifiedAnchor(value: unknown): value is VerifiedAnchor {
  return typeof value === 'object' && value !== null && verifiedAnchors.has(value);
}

/**
 * Every adapter calls this before it derives a deposit address. Throws `UnsupportedAnchorError`
 * unless the anchor was verified for this payment id: same family, scheme, network and contract.
 */
export function assertVerifiedAnchorForId(
  id: DecodedId,
  anchor: VerifiedAnchor,
  expectedFamily: string,
): void {
  if (!isVerifiedAnchor(anchor)) {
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
  if (asset.length > MAX_PAYLOAD_BYTES) return false;
  const rules = familyRules(familyCode);
  if (rules === undefined) return true;
  return Object.values(rules.schemes).some((scheme) => scheme.asset.accepts(asset));
}
