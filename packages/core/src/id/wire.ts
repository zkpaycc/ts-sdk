import { concatBytes } from '../bytes.js';
import { IdError } from '../errors.js';

/** In front of a length or a family code that does not fit into one byte. */
export const ESCAPE = 0xff;

export function uint16Bytes(value: number): Uint8Array {
  return Uint8Array.of(value >> 8, value & 0xff);
}

export function withLengthPrefix(bytes: Uint8Array): Uint8Array {
  const { length } = bytes;
  if (length > 0xffff) {
    throw new IdError('ID_LENGTH', `A field cannot have ${String(length)} bytes`, 'P5');
  }
  const prefix =
    length < ESCAPE
      ? Uint8Array.of(length)
      : concatBytes([Uint8Array.of(ESCAPE), uint16Bytes(length)]);
  return concatBytes([prefix, bytes]);
}

/** Reads a payload from front to back, and fails when the bytes end too early. */
export class PayloadReader {
  readonly #bytes: Uint8Array;
  #offset = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  get atEnd(): boolean {
    return this.#offset === this.#bytes.length;
  }

  readBytes(length: number, field: string): Uint8Array {
    const end = this.#offset + length;
    if (end > this.#bytes.length) {
      throw new IdError('ID_TRUNCATED', `The payload ends inside the ${field}`, 'P6');
    }
    const bytes = this.#bytes.slice(this.#offset, end);
    this.#offset = end;
    return bytes;
  }

  readByte(field: string): number {
    return this.#readUint(1, field);
  }

  readUint16(field: string): number {
    return this.#readUint(2, field);
  }

  readPrefixed(field: string): Uint8Array {
    const first = this.readByte(field);
    if (first !== ESCAPE) return this.readBytes(first, field);
    const length = this.readUint16(field);
    if (length < ESCAPE) {
      throw new IdError(
        'ID_LENGTH',
        `The ${field} has ${String(length)} bytes, written in the long form`,
        'P5',
      );
    }
    return this.readBytes(length, field);
  }

  #readUint(length: number, field: string): number {
    return this.readBytes(length, field).reduce((value, byte) => value * 256 + byte, 0);
  }
}
