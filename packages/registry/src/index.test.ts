import { describe, expect, it } from 'vitest';
import { REGISTRY_PACKAGE_NAME } from './index.js';
import { PUBLIC_RPCS_EXCLUDED_FROM_SNAPSHOT_HASH } from './public-rpcs.js';

describe('@zkpay/registry scaffold', () => {
  it('exports registry root and public-rpcs subpath', () => {
    expect(REGISTRY_PACKAGE_NAME).toBe('@zkpay/registry');
    expect(PUBLIC_RPCS_EXCLUDED_FROM_SNAPSHOT_HASH).toBe(true);
  });
});
