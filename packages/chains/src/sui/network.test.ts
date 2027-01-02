import { bytesToHex } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { chainIdentifierToNetworkRef } from './network.js';

describe('chainIdentifierToNetworkRef', () => {
  it.each([
    ['4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S', '35834a8a'],
    ['69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD', '4c78adac'],
    ['4c78adac', '4c78adac'],
    ['0x4C78ADAC', '4c78adac'],
  ])('reads %s', (chainIdentifier, networkRef) => {
    expect(bytesToHex(chainIdentifierToNetworkRef(chainIdentifier))).toBe(networkRef);
  });

  it.each(['', '2g', 'not a digest'])('refuses %j', (chainIdentifier) => {
    expect(() => chainIdentifierToNetworkRef(chainIdentifier)).toThrow();
  });
});
