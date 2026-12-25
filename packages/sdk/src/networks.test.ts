import { createRegistryClient, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { SdkConfigError } from './errors.js';
import { resolveNetwork, toNetworkInput } from './networks.js';

const registry = createRegistryClient(getSnapshot());

describe('resolveNetwork', () => {
  it.each([
    ['ethereum', 'eip155:1'],
    ['base', 'eip155:8453'],
    ['bnb', 'eip155:56'],
    ['solana', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'],
    ['sui', 'sui:mainnet'],
    ['sepolia', 'eip155:11155111'],
    ['base-sepolia', 'eip155:84532'],
    ['bnb-testnet', 'eip155:97'],
    ['solana-devnet', 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'],
    ['sui-testnet', 'sui:testnet'],
  ])('finds %s by its name and by its CAIP-2 id', (name, caip2) => {
    expect(resolveNetwork(registry, name).caip2).toBe(caip2);
    expect(resolveNetwork(registry, caip2).caip2).toBe(caip2);
  });

  it.each(['bsae', 'Base', '', 'eip155:1337', 'toString'])('names the choices for "%s"', (network) => {
    expect(() => resolveNetwork(registry, network)).toThrow(
      new SdkConfigError(
        `Unknown network "${network}". Use one of: ethereum, sepolia, bnb, base, base-sepolia, bnb-testnet, solana, solana-devnet, sui, sui-testnet`,
      ),
    );
  });
});

describe('toNetworkInput', () => {
  it('returns the id of a network that has no name', () => {
    const local = { ...resolveNetwork(registry, 'base'), caip2: 'eip155:31337' };

    expect(toNetworkInput(local)).toBe('eip155:31337');
  });
});
