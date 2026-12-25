import { describe, expect, it } from 'vitest';
import {
  bech32mChecksum,
  bytesToWords,
  checksumKind,
  wordOf,
  wordsToBytes,
  wordsToText,
} from './bech32m.js';

function split(text: string): [prefix: string, words: readonly number[]] {
  const separator = text.lastIndexOf('1');
  const words = Array.from(text.slice(separator + 1), (character) => wordOf(character) ?? NaN);
  return [text.slice(0, separator), words];
}

describe('checksumKind', () => {
  it.each([
    'a1lqfn3a',
    'an83characterlonghumanreadablepartthatcontainsthetheexcludedcharactersbioandnumber11sg7hg6',
    'abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx',
    `11${'l'.repeat(82)}ludsr8`,
    'split1checkupstagehandshakeupstreamerranterredcaperredlc445v',
    '?1v759aa',
  ])('finds the bech32m checksum of %s, a valid string of BIP-350', (text) => {
    expect(checksumKind(...split(text))).toBe('bech32m');
  });

  it.each(['a12uel5l', 'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw', '?1ezyfcl'])(
    'finds the older checksum of %s, a valid string of BIP-173',
    (text) => {
      expect(checksumKind(...split(text))).toBe('bech32');
    },
  );

  it('finds none in a string of BIP-350 whose checksum is for a prefix in capitals', () => {
    expect(checksumKind(...split('m1vuxwez'))).toBeUndefined();
  });
});

describe('bech32mChecksum', () => {
  it('writes the checksum of BIP-350', () => {
    const [prefix, words] = split('abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx');
    expect(wordsToText(bech32mChecksum(prefix, words.slice(0, -6)))).toBe('zd3ryx');
  });
});

describe('wordsToBytes', () => {
  it.each([1, 2, 3, 4, 5])('reads what bytesToWords wrote for %i bytes', (length) => {
    const bytes = new Uint8Array(length).fill(0xa5);
    expect(wordsToBytes(bytesToWords(bytes))).toEqual(bytes);
  });

  it.each([
    ['bits that are not zero', [0, 1]],
    ['a word that belongs to no byte', [0, 0, 0]],
  ])('refuses %s at the end', (_what, words) => {
    expect(wordsToBytes(words)).toBeUndefined();
  });
});
