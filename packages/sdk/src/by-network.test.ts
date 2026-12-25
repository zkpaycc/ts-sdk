import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { parseByNetwork, type ByNetwork } from './by-network.js';
import { SdkConfigError } from './errors.js';

const registry = createRegistryClient(getSnapshot());

function parse(values: ByNetwork<string> | undefined): ReadonlyMap<string, string> {
  return parseByNetwork('rpcs', values, registry, (value, network, entry) =>
    [value, network.name, entry].join(' | '),
  );
}

describe('parseByNetwork', () => {
  it('stores each value by the id of its network', () => {
    expect([...parse({ base: 'a', 'eip155:1': 'b' })]).toEqual([
      ['eip155:8453', 'a | Base | rpcs.base'],
      ['eip155:1', 'b | Ethereum | rpcs.eip155:1'],
    ]);
  });

  it('is empty when the option is left out', () => {
    expect(parse(undefined).size).toBe(0);
  });

  it('refuses two entries for one network', () => {
    expect(() => parse({ base: 'a', 'eip155:8453': 'b' })).toThrow(
      new SdkConfigError('rpcs has two entries for Base. Keep one'),
    );
  });

  it('refuses a network that does not exist', () => {
    expect(() => parse({ bsae: 'a' } as ByNetwork<string>)).toThrow('Unknown network "bsae"');
  });
});
