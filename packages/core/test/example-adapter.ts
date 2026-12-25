import { keccak_256 } from '@noble/hashes/sha3.js';
import { assertVerifiedAnchorForId, issueVerifiedAnchor } from '../src/adapter-internal.js';
import type { FamilyAdapter } from '../src/adapter.js';
import { bytesEqual, bytesToHex, hexToBytes, isAllZero } from '../src/bytes.js';
import { AddressError, UnsupportedAnchorError } from '../src/errors.js';
import { decodePayload, encodePayload, type DecodedId, type IdFields } from '../src/index.js';
import type { AdapterConformanceFixture } from '../src/testing.js';

export interface ExampleReader {
  getBalance(address: string): Promise<bigint>;
}

export type ExampleAdapter = FamilyAdapter<'example', ExampleReader, Record<string, never>>;

export const EXAMPLE_CODE = 0x0101;
export const EXAMPLE_NETWORK = Uint8Array.of(1);
export const EXAMPLE_ANCHOR = new Uint8Array(16).fill(0xaa);

const TOKEN = '22'.repeat(16);
const WALLET = `ex:${'11'.repeat(16)}`;

export function makeExampleId(fields: Partial<IdFields> = {}): DecodedId {
  return decodePayload(
    encodePayload({
      family: EXAMPLE_CODE,
      scheme: 1,
      networkRef: EXAMPLE_NETWORK,
      anchor: EXAMPLE_ANCHOR,
      destination: hexToBytes(WALLET.slice(3)),
      nonce: new Uint8Array(16).fill(0x9f),
      ...fields,
    }),
  );
}

function parseAddress(text: string): Uint8Array {
  if (!/^ex:[0-9a-f]{32}$/i.test(text)) {
    throw new AddressError('ADDRESS_SHAPE', `"${text}" is no example address`);
  }
  if (text !== text.toLowerCase()) {
    throw new AddressError('ADDRESS_CHECKSUM', `"${text}" has capitals`);
  }
  const bytes = hexToBytes(text.slice(3));
  if (isAllZero(bytes)) throw new AddressError('ADDRESS_ZERO', 'The zero address');
  return bytes;
}

/** An adapter for a family that `@zkpay/core` has never heard of. */
export const exampleAdapter: ExampleAdapter = {
  family: 'example',
  code: EXAMPLE_CODE,
  schemes: [1],
  tokenStandards: { example: 'token' },
  parseAddress,
  formatAddress: (bytes) => `ex:${bytesToHex(bytes)}`,
  encodeToken: (reference, standard) => {
    if (standard !== 'example' || !/^[0-9a-f]{32}$/.test(reference)) {
      throw new AddressError('ADDRESS_SHAPE', `"${reference}" is no ${standard} token`);
    }
    return hexToBytes(reference);
  },
  deploymentConstants: ({ anchor }) => {
    if (anchor === bytesToHex(EXAMPLE_ANCHOR)) return { prefix: 'ex' };
    throw new UnsupportedAnchorError(`Unknown contract ${anchor}`, 'anchor-mismatch');
  },
  checkAnchor: ({ fields }) =>
    Promise.resolve(
      bytesEqual(fields.anchor, EXAMPLE_ANCHOR)
        ? {
            status: 'verified',
            anchor: issueVerifiedAnchor({
              family: 'example',
              scheme: fields.scheme,
              anchor: fields.anchor,
              network: fields.networkRef,
              source: 'offline',
              constants: { prefix: 'ex' },
            }),
          }
        : { status: 'unsupported', reason: 'anchor-mismatch' },
    ),
  deriveDeposit: (id, anchor) =>
    Promise.resolve().then(() => {
      assertVerifiedAnchorForId(id, anchor, 'example');
      const raw = keccak_256(id.payload).slice(0, 16);
      return { family: 'example', scheme: 1, address: `ex:${bytesToHex(raw)}`, raw, extras: {} };
    }),
  paymentRequest: (_id, { address }) => ({ kind: 'uri', uri: `example:${address}`, address }),
  readBalances: async ({ address }, assets, reader) => {
    const amount = await reader.getBalance(address);
    return assets.map((asset) => ({ asset, amount }));
  },
  checkDestination: () => Promise.resolve({ status: 'unchecked', reason: 'no-check-for-family' }),
  createReader: () => ({ getBalance: () => Promise.resolve(0n) }),
};

export const exampleFixture: AdapterConformanceFixture<
  'example',
  ExampleReader,
  Record<string, never>
> = {
  adapter: exampleAdapter,
  validId: makeExampleId(),
  otherId: makeExampleId({ networkRef: Uint8Array.of(2) }),
  invalidAnchorId: makeExampleId({ anchor: new Uint8Array(16).fill(0xbb) }),
  deployment: { anchor: bytesToHex(EXAMPLE_ANCHOR), treasury: WALLET },
  unknownDeployment: { anchor: 'bb'.repeat(16), treasury: WALLET },
  validAddresses: [{ text: WALLET, network: EXAMPLE_NETWORK }],
  invalidAddresses: [
    { text: 'not-an-address', expectedCode: 'ADDRESS_SHAPE' },
    { text: `ex:${'AB'.repeat(16)}`, expectedCode: 'ADDRESS_CHECKSUM' },
    { text: `ex:${'00'.repeat(16)}`, expectedCode: 'ADDRESS_ZERO' },
  ],
  tokens: [{ reference: TOKEN, standard: 'example' }],
  assets: [{ caip19: 'example:1/slip44:1', raw: null, decimals: 9 }],
};
