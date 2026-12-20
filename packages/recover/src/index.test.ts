import { describe, expect, it } from 'vitest';
import { RECOVER_CLI_NAME, RECOVER_CORE } from './index.js';
import { formatBanner } from './cli.js';

describe('zkpay-recover scaffold', () => {
  it('exports CLI helpers', () => {
    expect(RECOVER_CLI_NAME).toBe('zkpay-recover');
    expect(RECOVER_CORE).toBe('@zkpay/core');
    expect(formatBanner()).toContain('zkpay-recover');
  });
});
