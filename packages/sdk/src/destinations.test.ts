import { AddressError, createAdapterSet } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { getNetwork, type Network } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET, WALLETS } from '../test/merchant.js';
import { DEFAULT_LAUNCH_ADAPTERS } from './chains.js';
import {
  parseDestinations,
  walletOn,
  type Destinations,
  type WalletsByFamily,
} from './destinations.js';
import { SdkConfigError } from './errors.js';

function parse(destinations: Destinations, extraFamilies: readonly string[] = []): WalletsByFamily {
  const adapters = createAdapterSet(DEFAULT_LAUNCH_ADAPTERS);
  return parseDestinations(destinations, adapters, new Set(extraFamilies));
}

describe('parseDestinations', () => {
  it('reads one wallet for each kind of chain', () => {
    const wallets = parse(WALLETS);

    expect([...wallets.keys()]).toEqual(['eip155', 'solana', 'sui']);
    expect(wallets.get('eip155')).toEqual([hexToBytes(WALLETS.evm)]);
    expect(wallets.get('sui')).toEqual([hexToBytes(WALLETS.sui)]);
  });

  it('keeps the order of a list', () => {
    const wallets = parse({ evm: [WALLETS.evm, FOREIGN_WALLET] });

    expect(wallets.get('eip155')).toEqual([hexToBytes(WALLETS.evm), hexToBytes(FOREIGN_WALLET)]);
  });

  it.each<[string, Destinations]>([
    ['an empty string', { evm: '' }],
    ['an empty list', { evm: [] }],
    ['a list with an empty string', { evm: [WALLETS.evm, ''] }],
    ['undefined', { evm: undefined } as unknown as Destinations],
  ])('refuses %s', (_label, destinations) => {
    expect(() => parse(destinations)).toThrow(new SdkConfigError('destinations.evm is empty'));
  });

  it('refuses a bad address anywhere in a list', () => {
    expect(() => parse({ evm: [WALLETS.evm, '0xnotanaddress'] })).toThrow(AddressError);
  });

  it.each(['eip155', 'ton', 'toString'])('does not know "%s"', (key) => {
    expect(() => parse({ [key]: WALLETS.evm })).toThrow(
      new SdkConfigError(`Unknown destination "${key}". Use one of: evm, solana, sui`),
    );
  });

  it('refuses two keys for the same chains', () => {
    const destinations = { evm: WALLETS.evm, eip155: FOREIGN_WALLET };

    expect(() => parse(destinations, ['eip155'])).toThrow(
      'destinations.evm and destinations.eip155 are for the same chains. Keep one',
    );
  });

  it('needs an adapter for each destination', () => {
    const adapters = createAdapterSet([]);

    expect(() => parseDestinations({ sui: WALLETS.sui }, adapters, new Set())).toThrow(
      'No adapter for destination "sui"',
    );
  });
});

describe('walletOn', () => {
  const base = getNetwork('eip155:8453') as Network;

  it('returns the first wallet, which new payments pay', () => {
    const wallets = parse({ evm: [WALLETS.evm, FOREIGN_WALLET] });

    expect(walletOn(wallets, base)).toEqual(hexToBytes(WALLETS.evm));
  });

  it('says which destination is missing', () => {
    expect(() => walletOn(parse({ solana: WALLETS.solana }), base)).toThrow(
      new SdkConfigError('No destination for Base. Set destinations.evm in createZkpay'),
    );
  });
});
