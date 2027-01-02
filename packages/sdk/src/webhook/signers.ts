import { formatChainAddress, parseChainAddress } from '@zkpay/chains/addresses';
import { AddressError } from '@zkpay/core';
import { listWebhookSigners, type WebhookSigner } from '@zkpay/registry';
import { SdkConfigError } from '../errors.js';

/** Addresses with their EIP-55 checksum. */
export type WebhookSigners = ReadonlySet<string>;

const DEFAULT_ENVIRONMENT = 'production';
const ACCEPTED_STATUSES: ReadonlySet<string> = new Set(['active', 'retiring']);

function parseSigner(address: string, option: string): string {
  try {
    const raw = parseChainAddress('eip155', address);
    const formatted = raw === undefined ? undefined : formatChainAddress('eip155', raw);
    if (formatted === undefined) throw new Error('eip155 address parser unavailable');
    return formatted;
  } catch (err: unknown) {
    if (!(err instanceof AddressError)) throw err;
    throw new SdkConfigError(`${option} holds something that is not an address: ${err.message}`);
  }
}

export function parseSigners(addresses: readonly string[], option: string): WebhookSigners {
  if (addresses.length === 0) throw new SdkConfigError(`${option} is empty`);
  return new Set(addresses.map((address) => parseSigner(address, option)));
}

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
