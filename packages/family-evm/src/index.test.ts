import { describe, expect, it } from 'vitest';
import { FAMILY_EVM } from './index.js';
import { FAMILY_EVM_SWEEP_SUBPATH } from './sweep.js';

describe('@zkpay/family-evm scaffold', () => {
  it('exports pure-JS root and sweep subpath', () => {
    expect(FAMILY_EVM.family).toBe('eip155');
    expect(FAMILY_EVM.code).toBe(0x01);
    expect(FAMILY_EVM_SWEEP_SUBPATH).toBe('@zkpay/family-evm/sweep');
  });
});
