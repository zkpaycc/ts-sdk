import type { IdError } from '../errors.js';
import type { DecodedId } from '../id/types.js';

export type Candidate =
  | {
      readonly kind: 'chainRequest';
      readonly family: string;
      /** For a token transfer, the recipient and not the token. */
      readonly address: string;
      readonly network?: string;
      readonly raw: string;
    }
  | { readonly kind: 'txHash'; readonly families: readonly string[]; readonly hash: string }
  | { readonly kind: 'address'; readonly family: string; readonly address: string }
  | { readonly kind: 'paymentRef'; readonly ref: string; readonly needsServer: true }
  | { readonly kind: 'digest'; readonly digest: string; readonly needsServer: true };

export type ParseResult =
  | { readonly kind: 'id'; readonly id: DecodedId; readonly from: 'text' | 'url' }
  | { readonly kind: 'error'; readonly error: IdError }
  | { readonly kind: 'candidates'; readonly items: readonly Candidate[] }
  | { readonly kind: 'unknown' };
