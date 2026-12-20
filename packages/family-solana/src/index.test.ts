import { describe, expect, it } from 'vitest';
import { FAMILY_SOLANA } from './index.js';
import { FAMILY_SOLANA_SWEEP_SUBPATH } from './sweep.js';

describe('@zkpay/family-solana scaffold', () => {
  it('exports pure-JS root and sweep subpath', () => {
    expect(FAMILY_SOLANA.family).toBe('solana');
    expect(FAMILY_SOLANA.code).toBe(0x03);
    expect(FAMILY_SOLANA_SWEEP_SUBPATH).toBe('@zkpay/family-solana/sweep');
  });
});
