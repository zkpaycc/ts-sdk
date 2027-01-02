import { keccak_256 } from '@noble/hashes/sha3.js';
import { Signature, recoverPublicKey } from '@noble/secp256k1';
import { formatChainAddress } from '@zkpay/chains/addresses';
import { concatBytes, encodeMinimalUint, hexToBytes, utf8ToBytes } from '@zkpay/core/bytes';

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

function encodeUint256(value: number): Uint8Array {
  const digits = encodeMinimalUint(BigInt(value));
  return concatBytes([new Uint8Array(32 - digits.length), digits]);
}

export function webhookDigest(id: string, timestamp: number, body: Uint8Array): Uint8Array {
  const webhook = hashAll(WEBHOOK_TYPE, hashText(id), encodeUint256(timestamp), keccak_256(body));
  return hashAll(TYPED_DATA_PREFIX, DOMAIN_SEPARATOR, webhook);
}

export function toSignerAddress(publicKey: Uint8Array): string {
  const formatted = formatChainAddress('eip155', keccak_256(publicKey.subarray(1)).subarray(12));
  if (formatted === undefined) throw new Error('eip155 address formatter unavailable');
  return formatted;
}

/** Refuses a high `s`, because anyone can turn a valid signature into a second one with it. */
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
