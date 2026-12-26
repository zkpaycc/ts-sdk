import { describe, expect, it } from 'vitest';
import { isDeployed, isOpen, isServed } from './deployments.js';

describe('what the status of a contract means', () => {
  it.each([
    ['planned', { open: false, served: false, deployed: false }],
    ['active', { open: true, served: true, deployed: true }],
    ['issuance-closed', { open: false, served: true, deployed: true }],
    ['recovery-only', { open: false, served: false, deployed: true }],
    ['a-later-status', { open: false, served: false, deployed: true }],
  ])('%s', (status, meaning) => {
    const deployment = { status };
    expect({
      open: isOpen(deployment),
      served: isServed(deployment),
      deployed: isDeployed(deployment),
    }).toEqual(meaning);
  });
});
