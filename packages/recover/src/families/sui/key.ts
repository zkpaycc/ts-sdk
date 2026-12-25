import { decodeSuiPrivateKey, type Keypair } from '@mysten/sui/cryptography';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { usageError } from '../../errors.js';

const KEYPAIRS: Partial<Record<string, { fromSecretKey(secret: Uint8Array): Keypair }>> = {
  ED25519: Ed25519Keypair,
  Secp256k1: Secp256k1Keypair,
  Secp256r1: Secp256r1Keypair,
};

export function parseKey(secret: string): Keypair {
  try {
    const { scheme, secretKey } = decodeSuiPrivateKey(secret);
    const keypair = KEYPAIRS[scheme]?.fromSecretKey(secretKey);
    if (keypair !== undefined) return keypair;
  } catch {
    // The text is no key at all.
  }
  throw usageError('The key is no Sui key. It is the suiprivkey1... text that sui keytool export prints');
}
