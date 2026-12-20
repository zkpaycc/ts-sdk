import { describe, expect, it } from 'vitest';
import { FAMILY_SUI } from './index.js';
import { FAMILY_SUI_SWEEP_SUBPATH } from './sweep.js';
import { FAMILY_SUI_GRPC_SUBPATH } from './grpc.js';

describe('@zkpay/family-sui scaffold', () => {
  it('exports pure-JS root, sweep, and grpc subpaths', () => {
    expect(FAMILY_SUI.family).toBe('sui');
    expect(FAMILY_SUI.code).toBe(0x05);
    expect(FAMILY_SUI_SWEEP_SUBPATH).toBe('@zkpay/family-sui/sweep');
    expect(FAMILY_SUI_GRPC_SUBPATH).toBe('@zkpay/family-sui/grpc');
  });
});
