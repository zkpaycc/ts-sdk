import { base58 } from '@scure/base';
import { hexToBytes } from '@zkpay/core/bytes';

const NETWORK_REF_LENGTH = 4;

/** Takes the first 4 bytes of the genesis digest as hex, or the whole digest in Base58. */
export function chainIdentifierToNetworkRef(chainIdentifier: string): Uint8Array {
  const digits = /^(?:0x)?([0-9a-f]{8})$/i.exec(chainIdentifier)?.[1];
  if (digits !== undefined) return hexToBytes(digits);
  const digest = base58.decode(chainIdentifier);
  if (digest.length < NETWORK_REF_LENGTH) {
    throw new RangeError(`Invalid Sui chain identifier "${chainIdentifier}"`);
  }
  return digest.slice(0, NETWORK_REF_LENGTH);
}
