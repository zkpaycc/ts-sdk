import { base58 } from '@scure/base';
import { hexToBytes } from '@zkpay/core/bytes';

const NETWORK_REF_LENGTH = 4;

/**
 * A payment id names its network by the first 4 bytes of the genesis checkpoint digest. A node
 * answers with those as 8 hex digits, or with the whole digest in Base58.
 */
export function chainIdentifierToNetworkRef(chainIdentifier: string): Uint8Array {
  const digits = /^(?:0x)?([0-9a-f]{8})$/i.exec(chainIdentifier)?.[1];
  if (digits !== undefined) return hexToBytes(digits);
  const digest = base58.decode(chainIdentifier);
  if (digest.length < NETWORK_REF_LENGTH) {
    throw new RangeError(`Invalid Sui chain identifier "${chainIdentifier}"`);
  }
  return digest.slice(0, NETWORK_REF_LENGTH);
}
