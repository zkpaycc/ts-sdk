import { describe, expect, it } from 'vitest';
import { CORE_PACKAGE_NAME, CORE_PROTOCOL_FORMAT } from './index.js';
import { ADAPTER_INTERNAL_READY } from './adapter-internal.js';
import { CORE_TESTING_READY } from './testing.js';

describe('@zkpay/core scaffold', () => {
  it('exports v2 protocol constants and subpaths', () => {
    expect(CORE_PACKAGE_NAME).toBe('@zkpay/core');
    expect(CORE_PROTOCOL_FORMAT).toBe(0x02);
    expect(ADAPTER_INTERNAL_READY).toBe(true);
    expect(CORE_TESTING_READY).toBe(true);
  });
});
