import { hexToBytes, utf8ToBytes } from '../src/bytes.js';
import { FAMILY_CODES, type IdFields, type KnownFamilyName } from '../src/index.js';

export const NONCE = hexToBytes('9f3a6c1e5b7d2048aa61c3f09e4d7b12');

const PAYMENTS: Readonly<
  Record<KnownFamilyName, Pick<IdFields, 'networkRef' | 'anchor' | 'destination'>>
> = {
  eip155: {
    networkRef: hexToBytes('2105'),
    anchor: new Uint8Array(20).fill(0xa1),
    destination: new Uint8Array(20).fill(0x11),
  },
  tron: {
    networkRef: hexToBytes('2b6653dc'),
    anchor: new Uint8Array(20).fill(0xa2),
    destination: new Uint8Array(20).fill(0x22),
  },
  solana: {
    networkRef: new Uint8Array(32).fill(0x45),
    anchor: new Uint8Array(32).fill(0xa3),
    destination: new Uint8Array(32).fill(0x33),
  },
  tvm: {
    networkRef: hexToBytes('ffffff11'),
    anchor: new Uint8Array(32).fill(0xa4),
    destination: new Uint8Array(32).fill(0x44),
  },
  sui: {
    networkRef: hexToBytes('35834a8a'),
    anchor: new Uint8Array(32).fill(0xa5),
    destination: new Uint8Array(32).fill(0x55),
  },
  near: {
    networkRef: utf8ToBytes('mainnet'),
    anchor: new Uint8Array(32).fill(0xa8),
    destination: utf8ToBytes('merchant.near'),
  },
};

/** The fields of a payment in the network's own coin, with any amount. */
export function paymentFields(
  family: KnownFamilyName,
  fields: Partial<IdFields> = {},
): Required<IdFields> {
  const base = { family: FAMILY_CODES[family], scheme: 1, nonce: NONCE, terms: [] };
  return { ...base, ...PAYMENTS[family], ...fields };
}
