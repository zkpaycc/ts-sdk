import { describe, expect, it } from 'vitest';
import {
  CORE_PACKAGE_NAME,
  CORE_PROTOCOL_FORMAT,
  FAMILIES,
  familyNameByCode,
} from './index.js';
import { issueVerifiedAnchor, isVerifiedAnchor } from './adapter-internal.js';
import { buildAdapterConformanceChecks } from './testing.js';

describe('@zkpay/core exports', () => {
  it('exports v2 protocol constants, family table, and subpaths', () => {
    expect(CORE_PACKAGE_NAME).toBe('@zkpay/core');
    expect(CORE_PROTOCOL_FORMAT).toBe(0x02);
    expect(FAMILIES.length).toBe(15);
    expect(familyNameByCode(0x01)).toBe('eip155');
    expect(familyNameByCode(0x06)).toBe('aptos');
    expect(familyNameByCode(0x0b)).toBe('cardano');
    expect(familyNameByCode(0x00)).toBeUndefined();
    expect(familyNameByCode(0xff)).toBeUndefined();
    expect(typeof issueVerifiedAnchor).toBe('function');
    expect(typeof isVerifiedAnchor).toBe('function');
    expect(typeof buildAdapterConformanceChecks).toBe('function');
  });
});
