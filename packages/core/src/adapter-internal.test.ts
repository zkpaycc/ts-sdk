import { describe, expect, it } from 'vitest';
import { EXAMPLE_ANCHOR, EXAMPLE_CODE, EXAMPLE_NETWORK, makeExampleId } from '../test/example-adapter.js';
import {
  assertVerifiedAnchorForId,
  isValidAssetTerm,
  isVerifiedAnchor,
  issueVerifiedAnchor,
} from './adapter-internal.js';
import type { FamilyAdapter, VerifiedAnchor, VerifiedAnchorFields } from './adapter.js';
import { utf8ToBytes } from './bytes.js';
import type { AnchorFailure } from './errors.js';
import { FAMILY_CODES } from './id/families/codes.js';

const FIELDS: VerifiedAnchorFields = {
  family: 'example',
  scheme: 1,
  anchor: EXAMPLE_ANCHOR,
  network: EXAMPLE_NETWORK,
  source: 'offline',
  constants: { prefix: 'ex' },
};

describe('a verified anchor', () => {
  it('is known as one', () => {
    expect(isVerifiedAnchor(issueVerifiedAnchor(FIELDS))).toBe(true);
  });

  it.each([
    ['an object with the same fields', FIELDS],
    ['a copy of one', { ...issueVerifiedAnchor(FIELDS) }],
    ['nothing', null],
    ['a text', 'anchor'],
  ])('is not %s', (_what, value) => {
    expect(isVerifiedAnchor(value)).toBe(false);
  });

  it('is not an object with the same fields for the compiler either', () => {
    // @ts-expect-error only issueVerifiedAnchor makes a VerifiedAnchor
    const anchor: VerifiedAnchor = FIELDS;
    expect(isVerifiedAnchor(anchor)).toBe(false);
  });

  it('keeps its bytes when the caller changes the input', () => {
    const input = EXAMPLE_ANCHOR.slice();
    const { anchor } = issueVerifiedAnchor({ ...FIELDS, anchor: input });
    input.fill(0);
    expect(anchor).toEqual(EXAMPLE_ANCHOR);
  });
});

describe('assertVerifiedAnchorForId', () => {
  const id = makeExampleId();

  it('lets the anchor of the payment pass', () => {
    expect(() => {
      assertVerifiedAnchorForId(id, issueVerifiedAnchor(FIELDS), 'example');
    }).not.toThrow();
  });

  it.each<[string, VerifiedAnchor, AnchorFailure]>([
    ['nobody verified', FIELDS as VerifiedAnchor, 'anchor-mismatch'],
    ['is of another family', issueVerifiedAnchor({ ...FIELDS, family: 'sui' }), 'anchor-mismatch'],
    ['is of another scheme', issueVerifiedAnchor({ ...FIELDS, scheme: 2 }), 'unknown-scheme'],
    [
      'is on another network',
      issueVerifiedAnchor({ ...FIELDS, network: Uint8Array.of(2) }),
      'network-mismatch',
    ],
    [
      'is another contract',
      issueVerifiedAnchor({ ...FIELDS, anchor: new Uint8Array(16) }),
      'anchor-mismatch',
    ],
  ])('refuses an anchor that %s', (_what, anchor, reason) => {
    expect(() => {
      assertVerifiedAnchorForId(id, anchor, 'example' satisfies FamilyAdapter['family']);
    }).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_ANCHOR', reason }));
  });
});

describe('isValidAssetTerm', () => {
  it.each([
    ['a token address', FAMILY_CODES.eip155, new Uint8Array(20).fill(1), true],
    ['the zero address', FAMILY_CODES.eip155, new Uint8Array(20), false],
    ['text that is no coin type', FAMILY_CODES.sui, utf8ToBytes('abc'), false],
    ['anything of a family that core does not know', EXAMPLE_CODE, new Uint8Array(3), true],
    ['more bytes than an id can hold', EXAMPLE_CODE, new Uint8Array(513), false],
    ['a coin type nested too deep', FAMILY_CODES.sui, utf8ToBytes(deepType(100_000)), false],
  ])('judges %s', (_what, family, asset, valid) => {
    expect(isValidAssetTerm(family, asset)).toBe(valid);
  });
});

function deepType(depth: number): string {
  return `0x${'1'.repeat(64)}::a::B<${'vector<'.repeat(depth)}u8${'>'.repeat(depth + 1)}`;
}
