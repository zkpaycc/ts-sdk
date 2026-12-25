import { describe, expect, it } from 'vitest';
import { listNetworks } from './index.js';
import { getPublicRpcs } from './public-rpcs.js';

describe('getPublicRpcs', () => {
  it.each(listNetworks().map(({ caip2 }) => caip2))('has a second node of %s', (caip2) => {
    expect(getPublicRpcs(caip2).length).toBeGreaterThanOrEqual(2);
  });

  it.each(['unknown:1', '', 'constructor', '__proto__'])('has nothing for "%s"', (caip2) => {
    expect(getPublicRpcs(caip2)).toEqual([]);
  });

  it('gives a list that no caller can change', () => {
    const urls = getPublicRpcs('eip155:8453') as string[];
    expect(() => urls.push('https://example.com')).toThrow(TypeError);
  });
});
