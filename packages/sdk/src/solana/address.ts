import { AddressError } from '@zkpay/core';
import { isAllZero } from '@zkpay/core/bytes';
import { base58 } from '@scure/base';

const ADDRESS_LENGTH = 32;
const MAX_TEXT_LENGTH = 44;

/** Accepts every public key, also the all-zero one of the System Program. */
export function decodeSolanaPubkeyRaw(text: string): Uint8Array {
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) {
    throw new AddressError('ADDRESS_SHAPE', `Invalid Solana base58 pubkey length: "${text}"`);
  }
  const bytes = decodeBase58(text);
  if (bytes.length !== ADDRESS_LENGTH) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Solana pubkey must decode to 32 bytes (got ${String(bytes.length)})`,
    );
  }
  return bytes;
}

function decodeBase58(text: string): Uint8Array {
  try {
    return base58.decode(text);
  } catch {
    throw new AddressError('ADDRESS_SHAPE', `Invalid Solana base58 encoding: "${text}"`);
  }
}

/** Refuses the all-zero address, which is the System Program and nobody's wallet. */
export function parseSolanaAddress(text: string): Uint8Array {
  const bytes = decodeSolanaPubkeyRaw(text);
  if (isAllZero(bytes)) {
    throw new AddressError(
      'ADDRESS_ZERO',
      'Solana address must not be the all-zero system program address',
    );
  }
  return bytes;
}

export function formatSolanaAddress(bytes: Uint8Array): string {
  if (bytes.length !== ADDRESS_LENGTH) {
    throw new AddressError(
      'ADDRESS_SHAPE',
      `Expected 32-byte Solana address (got ${String(bytes.length)})`,
    );
  }
  return base58.encode(bytes);
}
