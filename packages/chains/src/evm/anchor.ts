import {
  FAMILY_CODES,
  UnsupportedAnchorError,
  type AnchorCheck,
  type DecodedId,
  type ListedDeployment,
  type SchemeConstants,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { bytesEqual } from '@zkpay/core/bytes';
import { parseEip55Address } from './address.js';
import { schemeConstants } from './scheme.js';

function isFactory(anchor: Uint8Array): boolean {
  return bytesEqual(anchor, schemeConstants().factoryBytes);
}

export function deploymentConstants({ anchor }: ListedDeployment): SchemeConstants {
  if (!isFactory(parseEip55Address(anchor))) {
    throw new UnsupportedAnchorError(
      `This version of @zkpay/chains does not know the factory ${anchor}. Update @zkpay/chains to the latest version.`,
      'anchor-mismatch',
    );
  }
  return { ...schemeConstants() };
}

export function checkAnchor({ fields }: DecodedId): AnchorCheck {
  if (fields.family !== FAMILY_CODES.eip155) {
    return { status: 'unsupported', reason: 'anchor-mismatch' };
  }
  if (fields.scheme !== 1) return { status: 'unsupported', reason: 'unknown-scheme' };
  if (!isFactory(fields.anchor)) return { status: 'unsupported', reason: 'anchor-mismatch' };
  const anchor = issueVerifiedAnchor({
    family: 'eip155',
    scheme: 1,
    anchor: fields.anchor,
    network: fields.networkRef,
    source: 'offline',
    constants: { ...schemeConstants() },
  });
  return { status: 'verified', anchor };
}
