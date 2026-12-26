import { listWebhookSigners, type WebhookSigner } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { FOREIGN_WALLET, WALLETS } from '../../test/merchant.js';
import { SdkConfigError } from '../errors.js';
import { parseSigners, pinnedSigners } from './signers.js';

describe('parseSigners', () => {
  it('takes an address with and without the capitals of its checksum', () => {
    expect(parseSigners([FOREIGN_WALLET.toLowerCase()], 'signers')).toEqual(new Set([FOREIGN_WALLET]));
  });

  it('refuses an empty list, which would accept nothing', () => {
    expect(() => parseSigners([], 'signers')).toThrow(new SdkConfigError('signers is empty'));
  });

  it.each(['0x123', '', FOREIGN_WALLET.replace('F', 'f')])('refuses "%s"', (address) => {
    expect(() => parseSigners([FOREIGN_WALLET, address], 'signers')).toThrow(
      expect.objectContaining({
        name: 'SdkConfigError',
        message: expect.stringContaining('signers holds something that is not an address') as string,
      }) as Error,
    );
  });
});

describe('pinnedSigners', () => {
  it('are the production signers of the registry', () => {
    const [signer] = listWebhookSigners({ environment: 'production' });

    expect(pinnedSigners()).toEqual(new Set([signer?.address]));
  });

  it('are not the ones that the registry lists as retired', () => {
    const listed: readonly WebhookSigner[] = [
      { address: WALLETS.evm, environment: 'production', status: 'retiring' },
      { address: FOREIGN_WALLET, environment: 'production', status: 'retired' },
    ];

    expect(pinnedSigners('production', listed)).toEqual(parseSigners([WALLETS.evm], 'signers'));
  });

  it('do not exist for an unknown environment', () => {
    expect(() => pinnedSigners('staging')).toThrow(
      new SdkConfigError('There are no webhook signers for "staging". Use one of: production'),
    );
  });
});
