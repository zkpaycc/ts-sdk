import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { usageError } from '../../errors.js';

export function parseKey(secret: string): PrivateKeyAccount {
  const digits = /^(?:0x)?([0-9a-f]{64})$/i.exec(secret)?.[1];
  if (digits !== undefined) {
    try {
      return privateKeyToAccount(`0x${digits}`);
    } catch {
      // Not every number of 32 bytes is a key.
    }
  }
  throw usageError('This is not an EVM private key. A key has 64 hex digits, with or without 0x');
}
