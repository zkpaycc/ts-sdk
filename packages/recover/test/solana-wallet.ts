import { Buffer } from 'node:buffer';
import { generateKeyPairSync } from 'node:crypto';
import { formatSolanaAddress } from '@zkpay/sdk/solana';

export interface SolanaWallet {
  readonly address: string;
  /** What `solana-keygen` writes into its file. */
  readonly key: string;
}

export function makeSolanaWallet(): SolanaWallet {
  const { d = '', x = '' } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.from(x, 'base64url');
  return {
    address: formatSolanaAddress(publicKey),
    key: JSON.stringify([...Buffer.from(d, 'base64url'), ...publicKey]),
  };
}
