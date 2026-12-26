import type { IdError } from '../errors.js';
import type { DecodedId } from '../id/types.js';

/** One thing that a pasted text can be. */
export type Candidate =
  | {
      /** The payment link of another wallet, such as `solana:<address>`. */
      readonly kind: 'chainRequest';
      readonly family: string;
      /** Who the link pays. For a token transfer that is the recipient, not the token. */
      readonly address: string;
      /** The CAIP-2 id of the network, when the link names one. */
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
