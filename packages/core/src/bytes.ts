const textEncoder = new TextEncoder();
const textDecoderStrict = new TextDecoder('utf-8', { fatal: true });

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) {
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function isAllZero(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] !== 0) return false;
  }
  return true;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b !== undefined) {
      out += b.toString(16).padStart(2, '0');
    }
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (normalized.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(normalized)) {
    throw new RangeError(`Invalid hex string: "${hex}"`);
  }
  const out = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function encodeMinimalUint(value: bigint): Uint8Array {
  if (value < 0n) {
    throw new RangeError('Unsigned integer must be non-negative');
  }
  if (value === 0n) {
    return new Uint8Array(0);
  }
  const hex = value.toString(16);
  const padded = hex.length % 2 === 0 ? hex : `0${hex}`;
  return hexToBytes(padded);
}

export function decodeMinimalUint(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b !== undefined) {
      value = (value << 8n) | BigInt(b);
    }
  }
  return value;
}

export function isValidMinimalNonZeroUint(
  bytes: Uint8Array,
  minLen: number,
  maxLen: number,
): boolean {
  if (bytes.length < minLen || bytes.length > maxLen) return false;
  const first = bytes[0];
  return first !== undefined && first !== 0;
}

export function utf8ToBytes(text: string): Uint8Array {
  return textEncoder.encode(text);
}

export function bytesToUtf8Strict(bytes: Uint8Array): string | null {
  try {
    return textDecoderStrict.decode(bytes);
  } catch {
    return null;
  }
}
