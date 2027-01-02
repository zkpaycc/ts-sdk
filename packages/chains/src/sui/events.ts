import { bytesToUtf8Strict, toPrefixedHex } from '@zkpay/core/bytes';
import { readUint64 } from '../little-endian.js';
import { SUI_ADDRESS_LENGTH, normalizeSuiAddress } from './address.js';
import { normalizeSuiCoinType } from './coin-type.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

export interface ParsedSuiSweptEvent {
  readonly registry: string;
  readonly deposit: string;
  readonly destination: string;
  readonly digest: Uint8Array;
  readonly coinType: string;
  readonly merchantAmount: bigint;
  readonly feeAmount: bigint;
}

export interface ParsedSuiFeesCollectedEvent {
  readonly registry: string;
  readonly coinType: string;
  readonly amount: bigint;
}

export interface SuiRawEvent {
  readonly eventType?: string;
  readonly type?: string;
  readonly bcs?: Uint8Array;
  readonly contents?: Uint8Array;
}

class BcsCursor {
  #bytes: Uint8Array;
  #offset = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  readUleb128(): number {
    let value = 0;
    let shift = 0;
    for (;;) {
      const byte = this.#bytes[this.#offset];
      if (byte === undefined) throw new RangeError('Truncated BCS length');
      this.#offset += 1;
      value |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return value >>> 0;
      shift += 7;
      if (shift > 28) throw new RangeError('BCS length exceeds u32');
    }
  }

  readFixed(length: number): Uint8Array {
    if (this.#offset + length > this.#bytes.length) {
      throw new RangeError('Truncated BCS bytes');
    }
    const slice = this.#bytes.slice(this.#offset, this.#offset + length);
    this.#offset += length;
    return slice;
  }

  readAddress(): string {
    return toPrefixedHex(this.readFixed(SUI_ADDRESS_LENGTH));
  }

  readBytes(): Uint8Array {
    const length = this.readUleb128();
    return this.readFixed(length);
  }

  readString(): string {
    const text = bytesToUtf8Strict(this.readBytes());
    if (text === null) throw new RangeError('Invalid UTF-8 inside BCS string');
    return text;
  }

  readU64(): bigint {
    const slice = this.readFixed(8);
    return readUint64(slice, 0);
  }

  assertDone(): void {
    if (this.#offset !== this.#bytes.length) {
      throw new RangeError('Trailing bytes in BCS event payload');
    }
  }
}

export function parseSuiSweptEvent(bcs: Uint8Array): ParsedSuiSweptEvent {
  const cursor = new BcsCursor(bcs);
  const registry = cursor.readAddress();
  const deposit = cursor.readAddress();
  const destination = cursor.readAddress();
  const digest = cursor.readBytes();
  const coinType = cursor.readString();
  const merchantAmount = cursor.readU64();
  const feeAmount = cursor.readU64();
  cursor.assertDone();
  return { registry, deposit, destination, digest, coinType, merchantAmount, feeAmount };
}

export function parseSuiFeesCollectedEvent(bcs: Uint8Array): ParsedSuiFeesCollectedEvent {
  const cursor = new BcsCursor(bcs);
  const registry = cursor.readAddress();
  const coinType = cursor.readString();
  const amount = cursor.readU64();
  cursor.assertDone();
  return { registry, coinType, amount };
}

export function readSweptTotal(
  events: readonly SuiRawEvent[],
  context: {
    readonly packageId: string;
    readonly deposit: string;
    readonly coinType: string;
  },
): bigint {
  const sweptType = `${normalizeSuiAddress(context.packageId)}::${SUI_1_SCHEME.registryModule}::Swept`;
  const targetDeposit = normalizeSuiAddress(context.deposit);
  const targetCoinType = normalizeSuiCoinType(context.coinType);
  let total = 0n;
  for (const event of events) {
    const type = event.eventType ?? event.type;
    const payload = event.bcs ?? event.contents;
    if (type === undefined || payload === undefined) continue;
    if (normalizeSuiCoinType(type) !== sweptType) continue;
    const parsed = parseSuiSweptEvent(payload);
    if (normalizeSuiAddress(parsed.deposit) !== targetDeposit) continue;
    if (normalizeSuiCoinType(parsed.coinType) !== targetCoinType) continue;
    total += parsed.merchantAmount + parsed.feeAmount;
  }
  return total;
}
