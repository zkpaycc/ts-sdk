import { utf8ToBytes } from '../bytes.js';
import { IdError } from '../errors.js';
import { decodeId } from '../id/text.js';
import { findCandidates } from './candidates.js';
import { readChainRequest } from './chain-request.js';
import type { ParseResult } from './types.js';

const MAX_INPUT_BYTES = 8_192;
const PAYMENT_ID = /^zkpay1/i;

function readId(text: string, from: 'text' | 'url'): ParseResult {
  try {
    return { kind: 'id', id: decodeId(text.replace(/[ \t\r\n]+/g, '')), from };
  } catch (error) {
    if (error instanceof IdError) return { kind: 'error', error };
    throw error;
  }
}

/** What a checkout or explorer link, on any host, has as its payment id. */
function idPartOfUrl(link: string): string {
  try {
    const { hash, pathname } = new URL(link);
    const route = hash.startsWith('#/') ? hash.slice(1) : pathname;
    return decodeURIComponent(/^\/[px]\/([^/]+)\/?$/i.exec(route)?.[1] ?? '').trim();
  } catch {
    return '';
  }
}

/**
 * Tells what somebody pasted: a payment id, a checkout link, or what else it can be. It never
 * calls the network and never guesses: when a text can be several things, it returns all of them.
 */
export function parse(input: string): ParseResult {
  const text = input.trim();
  if (utf8ToBytes(text).length > MAX_INPUT_BYTES) {
    const message = `The input has more than ${String(MAX_INPUT_BYTES)} bytes`;
    return { kind: 'error', error: new IdError('PARSE_INPUT_TOO_LONG', message) };
  }
  if (PAYMENT_ID.test(text)) return readId(text, 'text');
  if (/^https?:\/\//i.test(text)) {
    const id = idPartOfUrl(text);
    return PAYMENT_ID.test(id) ? readId(id, 'url') : { kind: 'unknown' };
  }
  const request = readChainRequest(text);
  const items = request === undefined ? findCandidates(text) : [request];
  return items.length === 0 ? { kind: 'unknown' } : { kind: 'candidates', items };
}
