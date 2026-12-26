import { keccak_256 } from '@noble/hashes/sha3.js';
import { Signature, recoverPublicKey } from '@noble/secp256k1';
import { concatBytes, hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';
import { formatEip55Address } from '../evm/address.js';
import { encodeUint256 } from '../evm/uint256.js';

/** The EIP-712 domain `{ name: 'zkpay-webhook', version: '1' }`. */
const DOMAIN_SEPARATOR = hashAll(
  hashText('EIP712Domain(string name,string version)'),
  hashText('zkpay-webhook'),
  hashText('1'),
);
const WEBHOOK_TYPE = hashText('Webhook(string id,uint64 timestamp,bytes32 bodyHash)');
const TYPED_DATA_PREFIX = Uint8Array.of(0x19, 0x01);

const SIGNATURE_RE = /^0x[0-9a-fA-F]{130}$/;
const FIRST_RECOVERY_ID = 27;

function hashText(text: string): Uint8Array {
  return keccak_256(utf8ToBytes(text));
}

function hashAll(...parts: readonly Uint8Array[]): Uint8Array {
  return keccak_256(concatBytes(parts));
}

/** The EIP-712 hash that zkpay signs for a webhook. */
export function webhookDigest(id: string, timestamp: number, body: Uint8Array): Uint8Array {
  const webhook = hashAll(WEBHOOK_TYPE, hashText(id), encodeUint256(timestamp), keccak_256(body));
  return hashAll(TYPED_DATA_PREFIX, DOMAIN_SEPARATOR, webhook);
}

/** The address behind an uncompressed public key. */
export function toSignerAddress(publicKey: Uint8Array): string {
  return formatEip55Address(keccak_256(publicKey.subarray(1)).subarray(12));
}

/**
 * The address that signed the digest, or `undefined` for a malformed signature. A signature with a
 * high `s` is refused, because anyone can turn a valid one into a second one of that form.
 */
export function recoverSigner(digest: Uint8Array, signature: string): string | undefined {
  if (!SIGNATURE_RE.test(signature)) return undefined;
  const bytes = hexToBytes(signature);
  const recovery = (bytes[64] ?? 0) - FIRST_RECOVERY_ID;
  if (recovery !== 0 && recovery !== 1) return undefined;
  try {
    const parsed = Signature.fromBytes(bytes.subarray(0, 64)).addRecoveryBit(recovery);
    if (parsed.hasHighS()) return undefined;
    const options = { prehash: false, isCompressed: false };
    return toSignerAddress(recoverPublicKey(parsed.toBytes('recovered'), digest, options));
  } catch {
    return undefined;
  }
}
