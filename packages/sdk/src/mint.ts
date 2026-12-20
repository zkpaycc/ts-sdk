import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';

export const SDK_MINT_READY = typeof issueVerifiedAnchor === 'function';
