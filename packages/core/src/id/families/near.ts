import { bytesToUtf8Strict, utf8ToBytes } from '../../bytes.js';
import { fieldRule, ofLength, type FamilyRules } from './rules.js';

const NETWORK_NAME = /^[a-z0-9-]{1,32}$/;
const ACCOUNT_ID = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

/** The same rule as `near-account-id` 3.0.0. */
export function isValidNearAccountId(accountId: string): boolean {
  return accountId.length >= 2 && accountId.length <= 64 && ACCOUNT_ID.test(accountId);
}

function isAccountId(bytes: Uint8Array): boolean {
  return isValidNearAccountId(bytesToUtf8Strict(bytes) ?? '');
}

export const near: FamilyRules = {
  networkRef: fieldRule(
    'F-near-1',
    'ID_NETWORK',
    'near network ref must be 1..32 bytes of lowercase ASCII [a-z0-9-]',
    (bytes) => NETWORK_NAME.test(bytesToUtf8Strict(bytes) ?? ''),
  ),
  schemes: {
    1: {
      anchor: fieldRule(
        'F-near-2',
        'ID_ANCHOR',
        'near/1 anchor must be the 32-byte global contract code hash',
        ofLength(32),
      ),
      destination: fieldRule(
        'F-near-3',
        'ID_DESTINATION',
        'near/1 destination must be a valid NEAR account ID of 2..64 characters',
        isAccountId,
      ),
      asset: fieldRule(
        'F-near-4',
        'ID_TERM_VALUE',
        'near/1 asset term must be the NEAR account ID of a NEP-141 token, 2..64 characters',
        isAccountId,
      ),
    },
  },
  slip44: 397,
  toCaip2: (networkRef) => `near:${bytesToUtf8Strict(networkRef) ?? ''}`,
  fromCaip2: utf8ToBytes,
  tokenToCaip19: (asset) => `nep141:${bytesToUtf8Strict(asset) ?? ''}`,
};
