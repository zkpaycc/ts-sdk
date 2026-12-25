import { keccak_256 } from '@noble/hashes/sha3.js';
import { concatBytes } from '@zkpay/core/bytes';

const CREATE2_PREFIX = Uint8Array.of(0xff);

export function computeCreate2Address(
  deployer: Uint8Array,
  salt: Uint8Array,
  initcodeHash: Uint8Array,
): Uint8Array {
  if (deployer.length !== 20 || salt.length !== 32 || initcodeHash.length !== 32) {
    throw new RangeError('CREATE2 needs a deployer of 20 bytes and a salt and a hash of 32 bytes');
  }
  return keccak_256(concatBytes([CREATE2_PREFIX, deployer, salt, initcodeHash])).slice(12);
}
