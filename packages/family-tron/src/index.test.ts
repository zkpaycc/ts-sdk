import { describe, expect, it } from 'vitest';
import { FAMILY_TRON } from './index.js';
import { FAMILY_TRON_SWEEP_SUBPATH } from './sweep.js';

describe('@zkpay/family-tron scaffold', () => {
  it('exports pure-JS root and sweep subpath', () => {
    expect(FAMILY_TRON.family).toBe('tron');
    expect(FAMILY_TRON.code).toBe(0x02);
    expect(FAMILY_TRON_SWEEP_SUBPATH).toBe('@zkpay/family-tron/sweep');
  });
});
