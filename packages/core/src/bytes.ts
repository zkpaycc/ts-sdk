const textEncoder = new TextEncoder();
/** Keeps a leading byte-order mark, because `0x2::sui::SUI` with one is another coin type. */
const strictTextDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

export function isAllZero(bytes: Uint8Array): boolean {
  return bytes.every((byte) => byte === 0);
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

export function toPrefixedHex(bytes: Uint8Array): `0x${string}` {
  return `0x${bytesToHex(bytes)}`;
}

/** Takes hex with or without `0x`. */
export function hexToBytes(hex: string): Uint8Array {
  const digits = /^(?:0x)?((?:[0-9a-f]{2})*)$/i.exec(hex)?.[1];
  if (digits === undefined) throw new RangeError(`Invalid hex string: "${hex}"`);
  return Uint8Array.from({ length: digits.length / 2 }, (_, index) =>
    Number.parseInt(digits.slice(index * 2, index * 2 + 2), 16),
  );
}

/** Big-endian without leading zero bytes, so zero is empty. */
export function encodeMinimalUint(value: bigint): Uint8Array {
  if (value < 0n) throw new RangeError('Unsigned integer must be non-negative');
  if (value === 0n) return new Uint8Array(0);
  const digits = value.toString(16);
  return hexToBytes(digits.length % 2 === 0 ? digits : `0${digits}`);
}

export function decodeMinimalUint(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

export function isValidMinimalNonZeroUint(
  bytes: Uint8Array,
  minLength: number,
  maxLength: number,
): boolean {
  const first = bytes[0];
  return (
    bytes.length >= minLength && bytes.length <= maxLength && first !== undefined && first !== 0
  );
}

export function utf8ToBytes(text: string): Uint8Array {
  return textEncoder.encode(text);
}

/** `null` when the bytes are not UTF-8. */
export function bytesToUtf8Strict(bytes: Uint8Array): string | null {
  try {
    return strictTextDecoder.decode(bytes);
  } catch {
    return null;
  }
}
