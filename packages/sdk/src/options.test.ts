import { describe, expect, it } from 'vitest';
import { assertKnownOptions, assertOptions } from '@zkpay/core/adapter-internal';
import { SdkConfigError } from './errors.js';

interface Options {
  readonly amount?: string | undefined;
  readonly network?: string;
}

const NAMES = { amount: true, network: true } as const;

describe('assertOptions', () => {
  it('accepts options with a value, and ones that are left out', () => {
    expect(() => {
      assertOptions<Options>('createPayment', { network: 'base' }, NAMES);
    }).not.toThrow();
  });

  it('names a misspelled option and the ones there are', () => {
    const options = { amout: '25000000' } as Options;

    expect(() => {
      assertOptions('createPayment', options, NAMES);
    }).toThrow(new SdkConfigError('createPayment has no option "amout". Use one of: amount, network'));
  });

  it('refuses an option that is there but undefined', () => {
    expect(() => {
      assertOptions<Options>('createPayment', { amount: undefined }, NAMES);
    }).toThrow(
      new SdkConfigError('amount is undefined. Give createPayment a value or leave amount out'),
    );
  });

  it('knows no option from the prototype of an object', () => {
    const options = { toString: '1' } as Options;

    expect(() => {
      assertOptions('createPayment', options, NAMES);
    }).toThrow('createPayment has no option "toString"');
  });
});

describe('assertKnownOptions', () => {
  it('takes undefined for an option that is left out', () => {
    expect(() => {
      assertKnownOptions<Options>('listPayments', { amount: undefined }, NAMES);
    }).not.toThrow();
  });
});
