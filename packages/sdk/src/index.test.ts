import { describe, expect, it } from 'vitest';
import { SDK_LAUNCH_FAMILIES, SDK_REGISTRY_SOURCE } from './index.js';
import { SDK_MINT_READY } from './mint.js';
import { SDK_WEBHOOKS_ZERO_VIEM } from './webhooks.js';

describe('@zkpay/sdk scaffold', () => {
  it('auto-wires launch family roots with zero heavy chain SDKs', () => {
    expect(SDK_LAUNCH_FAMILIES).toEqual(['eip155', 'solana', 'sui']);
    expect(SDK_REGISTRY_SOURCE).toBe('@zkpay/registry');
    expect(SDK_MINT_READY).toBe(true);
    expect(SDK_WEBHOOKS_ZERO_VIEM).toBe(true);
  });
});
