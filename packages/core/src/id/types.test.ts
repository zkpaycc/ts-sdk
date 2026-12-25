import { describe, expect, it } from 'vitest';
import { FAMILIES, familyNameByCode } from './types.js';

describe('familyNameByCode', () => {
  it.each([
    [0x01, 'eip155'],
    [0x06, 'aptos'],
    [0x0b, 'cardano'],
  ])('knows code %i as %s', (code, name) => {
    expect(familyNameByCode(code)).toBe(name);
  });

  it.each([0x00, 0xff, 0x0101])('has no name for code %i', (code) => {
    expect(familyNameByCode(code)).toBeUndefined();
  });

  it('gives no two families the same code', () => {
    expect(new Set(FAMILIES.map(({ code }) => code)).size).toBe(FAMILIES.length);
  });
});
