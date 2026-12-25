import { describe, expect, it } from 'vitest';
import { expectIdError } from '../../test/id-error.js';
import { EXAMPLE } from '../../test/spec-example.js';
import { encodeTerms } from './terms.js';
import { CORE_TERM_TAGS } from './types.js';

describe('encodeTerms', () => {
  it('writes the bytes that end the payload', () => {
    const { payload, fields } = EXAMPLE;
    const encoded = encodeTerms(fields.terms);

    expect(encoded.length).toBeGreaterThan(0);
    expect(encoded).toEqual(payload.slice(-encoded.length));
  });

  it('writes nothing for a payment of any amount of the native coin', () => {
    expect(encodeTerms([])).toEqual(new Uint8Array());
  });

  it.each([
    ['descend', [CORE_TERM_TAGS.amount, CORE_TERM_TAGS.asset]],
    ['repeat', [CORE_TERM_TAGS.asset, CORE_TERM_TAGS.asset]],
  ])('refuses tags that %s', (_what, tags) => {
    const terms = tags.map((tag) => ({ tag, value: Uint8Array.of(1) }));

    expectIdError(() => encodeTerms(terms), 'ID_TERM_ORDER', 'P11');
  });
});
