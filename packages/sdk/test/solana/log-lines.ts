import { base64 } from '@scure/base';
import { parseSolanaAddress } from '../../src/solana/index.js';
import { MERCHANT } from './payment.js';

export const DIGEST = new Uint8Array(32).fill(0xd1);
export const NATIVE = new Uint8Array(32);

export function u64(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

/** What the program logs for a payment to `MERCHANT`. */
export function record(name: string, mint: Uint8Array, ...fields: readonly Uint8Array[]): string {
  const all = [
    new TextEncoder().encode(name),
    Uint8Array.of(1),
    mint,
    DIGEST,
    parseSolanaAddress(MERCHANT),
    ...fields,
  ];
  return `Program data: ${all.map((field) => base64.encode(field)).join(' ')}`;
}

export function call(program: string, depth: number, ...inner: readonly string[]): readonly string[] {
  return [`Program ${program} invoke [${String(depth)}]`, ...inner, `Program ${program} success`];
}
