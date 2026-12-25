import { SdkConfigError } from './errors.js';

/** 9999-12-31T23:59:59Z, the last time that has a four-digit year. */
const LATEST = 253_402_300_799;

export function toUnixSeconds(expiry: Date | number): number {
  const seconds = expiry instanceof Date ? Math.floor(expiry.getTime() / 1000) : expiry;
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > LATEST) {
    throw new SdkConfigError(
      'quoteExpiry must be a Date, or Unix time in whole seconds and not in milliseconds',
    );
  }
  return seconds;
}

/** Nobody can pay a price that is no longer valid, so this is a mistake in the caller's code. */
export function assertNotPast(expiry: Date | number | undefined): void {
  if (expiry !== undefined && toUnixSeconds(expiry) <= Date.now() / 1000) {
    throw new SdkConfigError('quoteExpiry is in the past');
  }
}
