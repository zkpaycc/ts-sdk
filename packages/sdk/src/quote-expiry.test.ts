import { describe, expect, it } from 'vitest';
import { SdkConfigError } from './errors.js';
import { assertNotPast, toUnixSeconds } from './quote-expiry.js';

const LAST_SECOND = Date.parse('9999-12-31T23:59:59Z') / 1000;

describe('toUnixSeconds', () => {
  it('takes Unix seconds as they are', () => {
    expect(toUnixSeconds(1_800_000_000)).toBe(1_800_000_000);
  });

  it('drops the milliseconds of a Date, so that the price never lasts longer than it says', () => {
    expect(toUnixSeconds(new Date('2027-01-15T08:00:00.999Z'))).toBe(1_800_000_000);
  });

  it('takes the last second of the year 9999', () => {
    expect(toUnixSeconds(LAST_SECOND)).toBe(LAST_SECOND);
  });

  it.each([
    ['milliseconds', 1_800_000_000_000],
    ['a fraction', 1_800_000_000.5],
    ['zero', 0],
    ['a negative time', -1],
    ['NaN', Number.NaN],
    ['an invalid Date', new Date('nonsense')],
    ['the year 10000', LAST_SECOND + 1],
  ])('refuses %s', (_label, expiry) => {
    expect(() => toUnixSeconds(expiry)).toThrow(
      new SdkConfigError(
        'quoteExpiry must be a Date, or Unix time in whole seconds and not in milliseconds',
      ),
    );
  });
});

describe('assertNotPast', () => {
  const secondsFromNow = (seconds: number): Date => new Date(Date.now() + seconds * 1000);

  it('accepts a time ahead, and none', () => {
    expect(() => {
      assertNotPast(secondsFromNow(60));
      assertNotPast(undefined);
    }).not.toThrow();
  });

  it('refuses a time that is over', () => {
    expect(() => {
      assertNotPast(secondsFromNow(-1));
    }).toThrow(new SdkConfigError('quoteExpiry is in the past'));
  });
});
