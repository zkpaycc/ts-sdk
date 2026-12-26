import { AddressError } from '@zkpay/core';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ID } from '../../test/sui/payment.js';
import { normalizeSuiAddress, parseSuiAddress } from './address.js';
import { buildCreateRegistryTx, buildImmutablePublishTx } from './deploy.js';
import { schemeConstants } from './scheme.js';

const SENDER = '0xbeef';

describe('buildImmutablePublishTx', () => {
  it('publishes the package and gives up its UpgradeCap', () => {
    const { commands, sender } = buildImmutablePublishTx(SENDER).getData();
    expect(sender).toBe(normalizeSuiAddress(SENDER));
    expect(commands).toEqual([
      expect.objectContaining({ $kind: 'Publish' }),
      expect.objectContaining({
        MoveCall: expect.objectContaining({
          package: normalizeSuiAddress('0x2'),
          module: 'package',
          function: 'make_immutable',
          arguments: [expect.objectContaining({ Result: 0 })],
        }) as unknown,
      }),
    ]);
  });
});

describe('buildCreateRegistryTx', () => {
  it('creates the Registry with the treasury of the scheme', () => {
    const { commands, inputs, sender } = buildCreateRegistryTx(SENDER, PACKAGE_ID).getData();
    const treasury = Buffer.from(parseSuiAddress(schemeConstants().treasury)).toString('base64');

    expect(sender).toBe(normalizeSuiAddress(SENDER));
    expect(commands).toEqual([
      expect.objectContaining({
        MoveCall: expect.objectContaining({
          package: PACKAGE_ID,
          module: 'deposit',
          function: 'create_registry',
          arguments: [expect.objectContaining({ Input: 0 })],
        }) as unknown,
      }),
    ]);
    expect(inputs.map(({ Pure }) => Pure?.bytes)).toEqual([treasury]);
  });

  it.each(['0x0', 'not-an-id'])('refuses the package id %s', (packageId) => {
    expect(() => buildCreateRegistryTx(SENDER, packageId)).toThrow(AddressError);
  });
});
