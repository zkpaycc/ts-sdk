import { describe, expect, it } from 'vitest';
import { FAMILY_TON } from './index.js';
import { FAMILY_TON_SWEEP_SUBPATH } from './sweep.js';

describe('@zkpay/family-ton scaffold', () => {
  it('exports tvm/1 root and sweep subpath', () => {
    expect(FAMILY_TON.family).toBe('tvm');
    expect(FAMILY_TON.code).toBe(0x04);
    expect(FAMILY_TON_SWEEP_SUBPATH).toBe('@zkpay/family-ton/sweep');
  });
});
