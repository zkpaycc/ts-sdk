import { createKeyPairSignerFromBytes, type KeyPairSigner } from '@solana/kit';
import { usageError } from '../../errors.js';

const KEY_LENGTH = 64;

function parseBytes(secret: string): Uint8Array | undefined {
  try {
    const numbers = JSON.parse(secret) as unknown;
    const isKey =
      Array.isArray(numbers) &&
      numbers.length === KEY_LENGTH &&
      numbers.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255);
    return isKey ? Uint8Array.from(numbers as number[]) : undefined;
  } catch {
    return undefined;
  }
}

export async function parseKey(secret: string): Promise<KeyPairSigner> {
  const bytes = parseBytes(secret);
  try {
    if (bytes !== undefined) return await createKeyPairSignerFromBytes(bytes);
  } catch {
    // The two halves do not belong together.
  }
  throw usageError('The key is no Solana key. It is the JSON list of 64 numbers that solana-keygen writes');
}
