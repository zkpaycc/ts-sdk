import { MAX_RFC3339_EPOCH_SECONDS } from '@zkpay/core';
import { SdkConfigError } from './errors.js';

const LATEST = Number(MAX_RFC3339_EPOCH_SECONDS);

export function toUnixSeconds(expiry: Date | number): number {
  const seconds = expiry instanceof Date ? Math.floor(expiry.getTime() / 1000) : expiry;
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > LATEST) {
    throw new SdkConfigError(
      'quoteExpiry must be a Date, or Unix time in whole seconds and not in milliseconds',
    );
  }
  return seconds;
}

export function assertNotPast(expiry: Date | number | undefined): void {
  if (expiry !== undefined && toUnixSeconds(expiry) <= Date.now() / 1000) {
    throw new SdkConfigError('quoteExpiry is in the past');
  }
}
