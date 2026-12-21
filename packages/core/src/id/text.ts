import { IdError } from '../errors.js';
import { decodePayload, encodePayload } from './payload.js';
import type { DecodedId, IdFields } from './types.js';

export const ID_HRP = 'zkpay' as const;
export const MIN_ID_TEXT_LENGTH = 52;
export const MAX_ID_TEXT_LENGTH = 832;

const BECH32_ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_CHAR_TO_VAL: ReadonlyMap<string, number> = new Map(
  BECH32_ALPHABET.split('').map((ch, idx) => [ch, idx]),
);

const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3] as const;

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) {
      if (((b >>> i) & 1) !== 0) {
        chk ^= GENERATOR[i] ?? 0;
      }
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i += 1) {
    out.push(hrp.charCodeAt(i) >> 5);
  }
  out.push(0);
  for (let i = 0; i < hrp.length; i += 1) {
    out.push(hrp.charCodeAt(i) & 31);
  }
  return out;
}

const ZKPAY_HRP_EXPANDED = hrpExpand(ID_HRP);

function createChecksum(words: readonly number[], constant: number): number[] {
  const values = [...ZKPAY_HRP_EXPANDED, ...words, 0, 0, 0, 0, 0, 0];
  const mod = (polymod(values) ^ constant) >>> 0;
  const ret: number[] = [];
  for (let p = 0; p < 6; p += 1) {
    ret.push((mod >>> (5 * (5 - p))) & 31);
  }
  return ret;
}

function toWords(bytes: Uint8Array): number[] {
  const words: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((acc >>> bits) & 31);
    }
  }
  if (bits > 0) {
    words.push((acc << (5 - bits)) & 31);
  }
  return words;
}

function fromWordsStrict(words: readonly number[]): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const word of words) {
    acc = (acc << 5) | word;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >>> bits) & 0xff);
    }
  }
  // T7: leftover padding bits MUST be < 5 and MUST all be 0.
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0) {
    throw new IdError('ID_TEXT_PADDING', 'Non-zero or excess trailing padding bits in bech32m data', 'T7');
  }
  return Uint8Array.from(out);
}

/**
 * Encodes either `IdFields` or canonical payload bytes into lowercase bech32m text (`zkpay1...`).
 * Always validates canonical payload rules before emitting text.
 */
export function encodeId(input: IdFields | Uint8Array): string {
  const payload = input instanceof Uint8Array ? decodePayload(input).payload : encodePayload(input);
  const words = toWords(payload);
  const checksum = createChecksum(words, BECH32M_CONST);
  let text = `${ID_HRP}1`;
  for (const w of words) text += BECH32_ALPHABET[w] ?? '';
  for (const c of checksum) text += BECH32_ALPHABET[c] ?? '';
  return text;
}

/**
 * ASCII-only lowercase (`A`..`Z` -> `a`..`z`), never applying Unicode case folding so look-alike
 * code points such as `U+212A` (Kelvin sign) cannot silently fold into ASCII `'k'` (`SPEC.md` §6.1).
 */
function asciiLowercase(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    out += code >= 0x41 && code <= 0x5a ? String.fromCharCode(code + 0x20) : text[i] ?? '';
  }
  return out;
}

/**
 * Strictly decodes a bech32m `zkpay1...` payment ID following `SPEC.md` Section 6.1 (`T1`..`T7` + `P1`..`P13`).
 */
export function decodeId(text: string): DecodedId {
  // T1: length 52..832 checked before any decoding work.
  if (text.length < MIN_ID_TEXT_LENGTH || text.length > MAX_ID_TEXT_LENGTH) {
    throw new IdError(
      'ID_TEXT_LENGTH',
      `ID length ${String(text.length)} outside valid range ${String(MIN_ID_TEXT_LENGTH)}..${String(MAX_ID_TEXT_LENGTH)}`,
      'T1',
    );
  }

  // T2: strictly single-case ASCII (all lowercase or all uppercase).
  let hasLower = false;
  let hasUpper = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x61 && code <= 0x7a) hasLower = true;
    else if (code >= 0x41 && code <= 0x5a) hasUpper = true;
    if (hasLower && hasUpper) {
      throw new IdError('ID_TEXT_CASE', 'Payment ID must not mix upper and lower case', 'T2');
    }
  }

  // T3: HRP before the last '1' must be exactly ASCII "zkpay" after ASCII-only lowercasing.
  const lower = asciiLowercase(text);
  const sepIdx = lower.lastIndexOf('1');
  if (sepIdx < 1 || lower.slice(0, sepIdx) !== ID_HRP) {
    throw new IdError('ID_TEXT_HRP', 'Payment ID HRP must be "zkpay"', 'T3');
  }

  // T4: every character after the separator must be in the bech32 alphabet.
  const dataPart = lower.slice(sepIdx + 1);
  const words: number[] = [];
  for (let i = 0; i < dataPart.length; i += 1) {
    const ch = dataPart[i] ?? '';
    const val = BECH32_CHAR_TO_VAL.get(ch);
    if (val === undefined) {
      throw new IdError('ID_TEXT_CHARSET', `Invalid bech32 character "${ch}" at index ${String(sepIdx + 1 + i)}`, 'T4');
    }
    words.push(val);
  }

  // T5 / T6: verify bech32m checksum; distinguish original bech32 constant as T6.
  const chk = polymod([...ZKPAY_HRP_EXPANDED, ...words]);
  if (chk !== BECH32M_CONST) {
    if (chk === BECH32_CONST) {
      throw new IdError('ID_TEXT_BECH32', 'Payment ID uses legacy bech32 checksum instead of bech32m', 'T6');
    }
    throw new IdError('ID_TEXT_CHECKSUM', 'Payment ID bech32m checksum verification failed', 'T5');
  }

  // T7: 5-bit to 8-bit conversion with strict zero padding.
  const payload = fromWordsStrict(words.slice(0, -6));

  // Step 8: payload & family rules P1..P13, F-*-1..4.
  return decodePayload(payload);
}

/**
 * Low-level BIP-350 helper exposed for unit testing BIP-350 vectors without affecting `decodeId`.
 * @internal
 */
export function verifyBech32mGeneric(
  text: string,
  limit = MAX_ID_TEXT_LENGTH,
): { hrp: string; words: number[]; constant: 'bech32m' | 'bech32' } | null {
  if (text.length < 8 || text.length > limit) return null;
  let hasLower = false;
  let hasUpper = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 33 || c > 126) return null;
    if (c >= 97 && c <= 122) hasLower = true;
    else if (c >= 65 && c <= 90) hasUpper = true;
  }
  if (hasLower && hasUpper) return null;
  const lower = text.toLowerCase();
  const pos = lower.lastIndexOf('1');
  if (pos < 1 || pos + 7 > lower.length) return null;
  const hrp = lower.slice(0, pos);
  const dataPart = lower.slice(pos + 1);
  const words: number[] = [];
  for (const ch of dataPart) {
    const v = BECH32_CHAR_TO_VAL.get(ch);
    if (v === undefined) return null;
    words.push(v);
  }
  const chk = polymod([...hrpExpand(hrp), ...words]);
  if (chk === BECH32M_CONST) return { hrp, words: words.slice(0, -6), constant: 'bech32m' };
  if (chk === BECH32_CONST) return { hrp, words: words.slice(0, -6), constant: 'bech32' };
  return null;
}
