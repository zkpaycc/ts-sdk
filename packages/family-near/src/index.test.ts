import { describe, expect, it } from 'vitest';
import { FAMILY_NEAR } from './index.js';
import { FAMILY_NEAR_SWEEP_SUBPATH } from './sweep.js';

describe('@zkpay/family-near scaffold', () => {
  it('exports near/1 root and sweep subpath', () => {
    expect(FAMILY_NEAR.family).toBe('near');
    expect(FAMILY_NEAR.code).toBe(0x08);
    expect(FAMILY_NEAR_SWEEP_SUBPATH).toBe('@zkpay/family-near/sweep');
  });
});
