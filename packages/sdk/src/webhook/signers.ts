import { AddressError } from '@zkpay/core';
import { listWebhookSigners, type WebhookSigner } from '@zkpay/registry';
import { SdkConfigError } from '../errors.js';
import { formatEip55Address, parseEip55Address } from '../evm/address.js';

/** The addresses whose signatures count, with the capitals of their checksum. */
export type WebhookSigners = ReadonlySet<string>;

const DEFAULT_ENVIRONMENT = 'production';
const ACCEPTED_STATUSES: ReadonlySet<string> = new Set(['active', 'retiring']);

function parseSigner(address: string, option: string): string {
  try {
    return formatEip55Address(parseEip55Address(address));
  } catch (err: unknown) {
    if (!(err instanceof AddressError)) throw err;
    throw new SdkConfigError(`${option} holds something that is not an address: ${err.message}`);
  }
}

/** Reads a merchant's own list of signers. `option` is what they call it. */
export function parseSigners(addresses: readonly string[], option: string): WebhookSigners {
  if (addresses.length === 0) throw new SdkConfigError(`${option} is empty`);
  return new Set(addresses.map((address) => parseSigner(address, option)));
}

/** The signers that this release ships with. Nothing at run time can add another one. */
export function pinnedSigners(
  environment: string = DEFAULT_ENVIRONMENT,
  listed: readonly WebhookSigner[] = listWebhookSigners(),
): WebhookSigners {
  const signers = listed.filter(
    (signer) => signer.environment === environment && ACCEPTED_STATUSES.has(signer.status),
  );
  if (signers.length === 0) {
    const choices = [...new Set(listed.map((signer) => signer.environment))].join(', ');
    throw new SdkConfigError(
      `There are no webhook signers for "${environment}". Use one of: ${choices}`,
    );
  }
  return parseSigners(signers.map(({ address }) => address), 'the registry');
}
