import type { AnyFamilyAdapter } from '@zkpay/core';
import { NETWORKS, getSnapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET, WALLETS } from '../test/merchant.js';
import { parseConfig, type ZkpayConfig } from './config.js';
import { eip155Adapter } from './evm/index.js';
import { anchorFromRegistry } from './mint.js';

const DESTINATIONS = { destinations: { evm: WALLETS.evm } };

function parse(options: Partial<ZkpayConfig> = {}): ReturnType<typeof parseConfig> {
  return parseConfig({ ...DESTINATIONS, ...options });
}

describe('the config of createZkpay', () => {
  it('needs only destinations', () => {
    const { api, checkoutOrigin, webhookSigners } = parse();

    expect(api).toEqual({ baseUrl: 'https://api.zkpay.cc', timeoutMs: 10_000 });
    expect(checkoutOrigin).toBe('https://pay.zkpay.cc');
    expect(webhookSigners.size).toBe(1);
  });

  it('takes a local API and checkout', () => {
    const { api, checkoutOrigin } = parse({
      baseUrl: 'http://localhost:3000/',
      checkoutOrigin: 'http://localhost:5173/',
    });

    expect(api.baseUrl).toBe('http://localhost:3000');
    expect(checkoutOrigin).toBe('http://localhost:5173');
  });

  it.each<[string, Partial<ZkpayConfig>, string]>([
    ['a misspelled option', { apikey: 'zk_test_1' } as object, 'createZkpay has no option "apikey"'],
    [
      'an environment variable that is not set',
      { apiKey: undefined } as unknown as Partial<ZkpayConfig>,
      'apiKey is undefined. Give createZkpay a value or leave apiKey out',
    ],
    ['an empty key', { apiKey: '' }, 'apiKey is empty. Leave it out'],
    ['no time to answer', { timeoutMs: 0 }, 'timeoutMs must be a number above 0'],
    ['a negative timeout', { timeoutMs: -1 }, 'timeoutMs must be a number above 0'],
    ['a timeout that is no number', { timeoutMs: Number.NaN }, 'timeoutMs must be a number above 0'],
    ['an API without a scheme', { baseUrl: 'api.example' }, 'baseUrl must be a URL such as'],
    ['a checkout without a scheme', { checkoutOrigin: 'pay.example' }, 'checkoutOrigin must be a URL'],
    ['no webhook signer', { webhookSigners: [] }, 'webhookSigners is empty'],
    ['a signer that is no address', { webhookSigners: ['0x123'] }, 'webhookSigners holds something'],
    ['an unknown environment', { webhookEnvironment: 'staging' }, 'Use one of: production'],
    ['an RPC without a scheme', { rpcs: { base: 'rpc.example' } }, 'rpcs.base must be an http(s) URL'],
    ['an unknown destination', { destinations: { eip155: FOREIGN_WALLET } }, 'evm, solana'],
  ])('refuses %s at startup', (_label, options, message) => {
    expect(() => parse(options)).toThrow(
      expect.objectContaining({
        name: 'SdkConfigError',
        message: expect.stringContaining(message) as string,
      }) as Error,
    );
  });

  it('never repeats a key in an error', () => {
    expect(() => parse({ apiKey: 'zk_live_secret', timeoutMs: 0 })).not.toThrow('zk_live_secret');
  });

  describe('anchorOverrides', () => {
    const anchorOn = (family: string, caip2: string): ReturnType<typeof anchorFromRegistry> =>
      anchorFromRegistry(getSnapshot(), family, 1, caip2);

    it('are kept by network', () => {
      const anchor = anchorOn('eip155', NETWORKS.BASE_SEPOLIA);
      const { merchant } = parse({ anchorOverrides: { 'base-sepolia': anchor } });

      expect([...merchant.anchorOverrides]).toEqual([[NETWORKS.BASE_SEPOLIA, anchor]]);
    });

    it.each([
      ['network', anchorOn('eip155', NETWORKS.SEPOLIA)],
      ['family', anchorOn('sui', NETWORKS.SUI_TESTNET)],
    ])('are refused for another %s', (_label, anchor) => {
      expect(() => parse({ anchorOverrides: { 'base-sepolia': anchor } })).toThrow(
        'The anchor override for Base Sepolia belongs to another network',
      );
    });
  });

  describe('adapters', () => {
    const evm = eip155Adapter as unknown as AnyFamilyAdapter;
    const other = { ...evm, code: 200, family: 'other' };

    it('add a chain with a destination of its own', () => {
      const { merchant } = parse({
        adapters: [other],
        destinations: { ...DESTINATIONS.destinations, other: FOREIGN_WALLET },
      });

      expect([...merchant.wallets.keys()]).toEqual(['eip155', 'other']);
      expect(merchant.chains.adapters.getByFamily('other')).toBe(other);
    });

    it('replace the one of the same chains', () => {
      const replacement = { ...evm };

      const { merchant } = parse({ adapters: [replacement] });

      expect(merchant.chains.adapters.getByFamily('eip155')).toBe(replacement);
      expect(merchant.chains.adapters.getByFamily('sui')).toBeDefined();
    });
  });
});
