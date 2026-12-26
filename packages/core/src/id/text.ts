import { IdError } from '../errors.js';
import {
  CHECKSUM_WORDS,
  bech32mChecksum,
  bytesToWords,
  checksumKind,
  wordOf,
  wordsToBytes,
  wordsToText,
} from './bech32m.js';
import { decodePayload, encodePayload } from './payload.js';
import type { DecodedId, IdFields } from './types.js';

const PREFIX = 'zkpay';
const SEPARATOR = '1';
const MIN_LENGTH = 52;
/** No payment id has more characters. */
export const MAX_ID_TEXT_LENGTH = 832;

/** Writes a payment id, `zkpay1...`, from its fields or its payload. */
export function encodeId(input: IdFields | Uint8Array): string {
  const payload = input instanceof Uint8Array ? decodePayload(input).payload : encodePayload(input);
  const words = bytesToWords(payload);
  return `${PREFIX}${SEPARATOR}${wordsToText([...words, ...bech32mChecksum(PREFIX, words)])}`;
}

function checkLength(text: string): void {
  if (text.length >= MIN_LENGTH && text.length <= MAX_ID_TEXT_LENGTH) return;
  throw new IdError(
    'ID_TEXT_LENGTH',
    `A payment id has ${String(MIN_LENGTH)} to ${String(MAX_ID_TEXT_LENGTH)} characters, not ${String(text.length)}`,
    'T1',
  );
}

function checkCase(text: string): void {
  if (/[a-z]/.test(text) && /[A-Z]/.test(text)) {
    throw new IdError('ID_TEXT_CASE', 'Payment ID must not mix upper and lower case', 'T2');
  }
}

/** Only `A` to `Z`: in Unicode, the Kelvin sign (U+212A) would become a `k` too. */
function asciiLowercase(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function splitPrefix(text: string): string {
  const separator = text.lastIndexOf(SEPARATOR);
  if (text.slice(0, Math.max(separator, 0)) !== PREFIX) {
    throw new IdError('ID_TEXT_HRP', `A payment id starts with "${PREFIX}${SEPARATOR}"`, 'T3');
  }
  return text.slice(separator + 1);
}

function toWord(character: string): number {
  const word = wordOf(character);
  if (word === undefined) {
    throw new IdError('ID_TEXT_CHARSET', `A payment id has no "${character}"`, 'T4');
  }
  return word;
}

function checkChecksum(words: readonly number[]): void {
  const kind = checksumKind(PREFIX, words);
  if (kind === 'bech32m') return;
  if (kind === 'bech32') {
    throw new IdError('ID_TEXT_BECH32', 'The checksum is bech32 instead of bech32m', 'T6');
  }
  throw new IdError('ID_TEXT_CHECKSUM', 'The checksum is wrong: a character was changed', 'T5');
}

/**
 * Reads a payment id, `zkpay1...`. Throws `IdError` when it is damaged or not written the way
 * `encodeId` writes it. An id in capitals is the same id.
 */
export function decodeId(text: string): DecodedId {
  checkLength(text);
  checkCase(text);
  const words = Array.from(splitPrefix(asciiLowercase(text)), toWord);
  checkChecksum(words);
  const payload = wordsToBytes(words.slice(0, -CHECKSUM_WORDS));
  if (payload === undefined) {
    throw new IdError('ID_TEXT_PADDING', 'The last bits must be zero', 'T7');
  }
  return decodePayload(payload);
}
