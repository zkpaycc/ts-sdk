import { NETWORKS, createRegistryClient, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { SdkConfigError } from './errors.js';
import { resolveNetwork } from './mint.js';
import { toNetworkId } from './networks.js';

describe('network names', () => {
  const registry = createRegistryClient(getSnapshot());

  it.each([
    ['ethereum', 'Ethereum', NETWORKS.ETHEREUM],
    ['base', 'Base', NETWORKS.BASE],
    ['bnb', 'BNB Smart Chain', NETWORKS.BSC],
    ['solana', 'Solana', NETWORKS.SOLANA_MAINNET],
    ['sui', 'Sui', NETWORKS.SUI_MAINNET],
    ['sepolia', 'Ethereum Sepolia', NETWORKS.SEPOLIA],
    ['base-sepolia', 'Base Sepolia', NETWORKS.BASE_SEPOLIA],
    ['bnb-testnet', 'BNB Smart Chain Testnet', NETWORKS.BSC_TESTNET],
    ['solana-devnet', 'Solana Devnet', NETWORKS.SOLANA_DEVNET],
    ['sui-testnet', 'Sui Testnet', NETWORKS.SUI_TESTNET],
  ])('%s is %s', (name, registryName, id) => {
    expect(resolveNetwork(registry, name)).toMatchObject({ name: registryName, caip2: id });
    expect(resolveNetwork(registry, id).name).toBe(registryName);
  });

  it('names every network in the registry', () => {
    const named = new Set<string>(Object.values(NETWORKS));
    expect(registry.listNetworks().filter((net) => !named.has(net.caip2))).toEqual([]);
  });

  it.each(['bsae', 'Base', 'toString', ''])('refuses "%s" and lists the names', (name) => {
    expect(() => resolveNetwork(registry, name)).toThrow(SdkConfigError);
    expect(() => resolveNetwork(registry, name)).toThrow('Use one of: ethereum, base, bnb,');
  });

  it('leaves an id it does not know as it is', () => {
    expect(toNetworkId('eip155:999')).toBe('eip155:999');
  });
});
