/** Five bits each. */
type Words = readonly number[];

const ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const WORD_BY_CHARACTER: ReadonlyMap<string, number> = new Map(
  Array.from(ALPHABET, (character, word) => [character, word]),
);
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3] as const;
const BECH32M_RESIDUE = 0x2bc830a3;
const BECH32_RESIDUE = 1;

export const CHECKSUM_WORDS = 6;

function polymod(words: Words): number {
  let checksum = 1;
  for (const word of words) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ word;
    for (const [bit, generator] of GENERATOR.entries()) {
      if (((top >>> bit) & 1) === 1) checksum ^= generator;
    }
  }
  return checksum >>> 0;
}

function prefixWords(prefix: string): Words {
  const codes = Array.from(prefix, (character) => character.charCodeAt(0));
  return [...codes.map((code) => code >> 5), 0, ...codes.map((code) => code & 31)];
}

/** The words that go behind `words`, so that a reader notices a wrong character. */
export function bech32mChecksum(prefix: string, words: Words): Words {
  const padding = Array<number>(CHECKSUM_WORDS).fill(0);
  const residue = polymod([...prefixWords(prefix), ...words, ...padding]) ^ BECH32M_RESIDUE;
  return padding.map((_, index) => (residue >>> (5 * (CHECKSUM_WORDS - 1 - index))) & 31);
}

/** Which checksum the last six words are. `undefined` when they are none, so the text is damaged. */
export function checksumKind(prefix: string, words: Words): 'bech32m' | 'bech32' | undefined {
  const residue = polymod([...prefixWords(prefix), ...words]);
  if (residue === BECH32M_RESIDUE) return 'bech32m';
  return residue === BECH32_RESIDUE ? 'bech32' : undefined;
}

export function wordOf(character: string): number | undefined {
  return WORD_BY_CHARACTER.get(character);
}

export function wordsToText(words: Words): string {
  return words.map((word) => ALPHABET.charAt(word)).join('');
}

export function bytesToWords(bytes: Uint8Array): Words {
  const words: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((buffer >>> bits) & 31);
    }
  }
  if (bits > 0) words.push((buffer << (5 - bits)) & 31);
  return words;
}

/** `undefined` when the bits left over are a whole word or not zero. */
export function wordsToBytes(words: Words): Uint8Array | undefined {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const word of words) {
    buffer = (buffer << 5) | word;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 0xff);
    }
  }
  const leftover = buffer & ((1 << bits) - 1);
  return bits < 5 && leftover === 0 ? Uint8Array.from(bytes) : undefined;
}
