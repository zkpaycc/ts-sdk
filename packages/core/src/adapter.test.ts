import { keccak_256 } from '@noble/hashes/sha3.js';
import { describe, expect, it } from 'vitest';
import {
  assertVerifiedAnchorForId,
  isValidAssetTerm,
  isVerifiedAnchor,
  issueVerifiedAnchor,
} from './adapter-internal.js';
import {
  DESTINATION_REFUSAL_CODES,
  createAdapterSet,
  type AnchorCheck,
  type AssetRef,
  type Balance,
  type Deposit,
  type DestinationCheck,
  type FamilyAdapter,
  type PaymentRequest,
  type VerifiedAnchor,
} from './adapter.js';
import { bytesEqual, bytesToHex, concatBytes, hexToBytes, isAllZero } from './bytes.js';
import {
  AddressError,
  IdError,
  UnsupportedAnchorError,
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  ZkpayError,
} from './errors.js';
import { digest } from './id/digest.js';
import { decodePayload, encodePayload } from './id/payload.js';
import { encodeId } from './id/text.js';
import { FAMILY_CODES, type DecodedId } from './id/types.js';
import { defineAdapterConformanceSuite, runAdapterConformanceChecks } from './testing.js';

/**
 * Synthetic 7th family (`'example'`, escaped code `0x0101`) compiled strictly against
 * `@zkpay/core`'s public interfaces with ZERO edits to `@zkpay/core` (`D-170`, `SDK-02`).
 */
interface FakeExampleReader {
  readonly endpoint: string;
  getNativeBalance(address: string): Promise<bigint>;
}

interface FakeExampleExtras extends Record<string, unknown> {
  readonly exampleTag: string;
}

const EXAMPLE_FAMILY_CODE = 0x0101;
const EXPECTED_ANCHOR = new Uint8Array(16).fill(0xaa);
const DIFFERENT_ANCHOR = new Uint8Array(16).fill(0xbb);
const EXAMPLE_NET = new Uint8Array([0x01]);
const EXAMPLE_DEST = new Uint8Array(16).fill(0x11);
const EXAMPLE_NONCE = hexToBytes('9f3a6c1e5b7d2048aa61c3f09e4d7b12');

function makeExampleId(anchor: Uint8Array, scheme = 1): DecodedId {
  return decodePayload(
    encodePayload({
      family: EXAMPLE_FAMILY_CODE,
      scheme,
      networkRef: EXAMPLE_NET,
      anchor,
      destination: EXAMPLE_DEST,
      nonce: EXAMPLE_NONCE,
    }),
  );
}

function createFakeExampleAdapter(opts?: {
  readonly skipAnchorCheckInDerive?: boolean;
  readonly skipBrandCheckInDerive?: boolean;
  readonly leakIdInPaymentRequest?: boolean;
}): FamilyAdapter<'example', FakeExampleReader, FakeExampleExtras> {
  return {
    family: 'example',
    code: EXAMPLE_FAMILY_CODE,
    schemes: [1],
    tokenStandards: {},

    encodeToken(reference: string): Uint8Array {
      throw new AddressError('ADDRESS_SHAPE', `There are no tokens on example: "${reference}"`);
    },

    deploymentConstants: () => ({ prefix: 'ex' }),

    parseAddress(text: string): Uint8Array {
      if (!/^ex:[0-9a-fA-F]{32}$/.test(text)) {
        throw new AddressError('ADDRESS_SHAPE', `Invalid example address: "${text}"`);
      }
      const hexPart = text.slice(3);
      if (hexPart !== hexPart.toLowerCase()) {
        throw new AddressError('ADDRESS_CHECKSUM', `Example address must be lowercase: "${text}"`);
      }
      const bytes = hexToBytes(hexPart);
      if (isAllZero(bytes)) {
        throw new AddressError('ADDRESS_ZERO', 'Zero example address is forbidden');
      }
      return bytes;
    },

    formatAddress(bytes: Uint8Array): string {
      return `ex:${bytesToHex(bytes)}`;
    },

    checkAnchor(id: DecodedId): Promise<AnchorCheck> {
      if (id.fields.scheme !== 1) {
        return Promise.resolve({ status: 'unsupported', reason: 'unknown-scheme' });
      }
      if (!bytesEqual(id.fields.anchor, EXPECTED_ANCHOR)) {
        return Promise.resolve({ status: 'unsupported', reason: 'anchor-mismatch' });
      }
      const verified = issueVerifiedAnchor({
        family: 'example',
        scheme: 1,
        anchor: id.fields.anchor,
        network: id.fields.networkRef,
        source: 'offline',
        constants: { prefix: 'ex' },
      });
      return Promise.resolve({ status: 'verified', anchor: verified });
    },

    deriveDeposit(
      id: DecodedId,
      anchor: VerifiedAnchor,
    ): Promise<Deposit<FakeExampleExtras>> {
      return Promise.resolve().then(() => {
        if (opts?.skipBrandCheckInDerive === true) {
          if (!bytesEqual(anchor.anchor, id.fields.anchor)) {
            throw new UnsupportedAnchorError('anchor mismatch', 'anchor-mismatch');
          }
        } else if (opts?.skipAnchorCheckInDerive !== true) {
          assertVerifiedAnchorForId(id, anchor, 'example');
        }

        const raw = keccak_256(
          concatBytes([id.fields.anchor, id.fields.destination, digest(id.payload)]),
        ).slice(0, 16);
        return {
          family: 'example',
          scheme: id.fields.scheme,
          address: `ex:${bytesToHex(raw)}`,
          raw,
          extras: { exampleTag: 'synthetic-7th-family' },
        };
      });
    },

    paymentRequest(id: DecodedId, deposit: Deposit<FakeExampleExtras>): PaymentRequest {
      if (opts?.leakIdInPaymentRequest === true) {
        return { kind: 'address', address: deposit.address, note: encodeId(id.payload) };
      }
      return { kind: 'uri', uri: `example:${deposit.address}`, address: deposit.address };
    },

    async readBalances(
      deposit: Deposit<FakeExampleExtras>,
      assets: readonly AssetRef[],
      reader: FakeExampleReader,
    ): Promise<readonly Balance[]> {
      const nativeBal = await reader.getNativeBalance(deposit.address);
      return assets.map((asset) => ({ asset, amount: asset.raw === null ? nativeBal : 0n }));
    },

    checkDestination(): Promise<DestinationCheck> {
      return Promise.resolve({ status: 'unchecked', reason: 'no-check-for-family' });
    },

    createReader(endpoint: string | readonly string[]): FakeExampleReader {
      const url = typeof endpoint === 'string' ? endpoint : (endpoint[0] ?? '');
      return {
        endpoint: url,
        getNativeBalance: () => Promise.resolve(0n),
      };
    },
  };
}

describe('FamilyAdapter, VerifiedAnchor, AdapterSet, and conformance kit (SDK-02)', () => {
  const validId = makeExampleId(EXPECTED_ANCHOR);
  const otherId = makeExampleId(DIFFERENT_ANCHOR);
  const validAdapter = createFakeExampleAdapter();

  const baseFixture = {
    adapter: validAdapter,
    validId,
    otherId,
    invalidAnchorId: otherId,
    validAddresses: [
      {
        text: `ex:${'11'.repeat(16)}`,
        network: EXAMPLE_NET,
        canonicalText: `ex:${'11'.repeat(16)}`,
      },
    ],
    invalidAddresses: [
      { text: 'not-an-address', expectedCode: 'ADDRESS_SHAPE' as const },
      { text: `ex:${'AB'.repeat(16)}`, expectedCode: 'ADDRESS_CHECKSUM' as const },
      { text: `ex:${'00'.repeat(16)}`, expectedCode: 'ADDRESS_ZERO' as const },
    ],
  };

  describe('conformance kit on compliant synthetic 7th family', () => {
    defineAdapterConformanceSuite({ it }, baseFixture);
  });

  it('conformance kit fails when an adapter skips anchor comparison, skips brand check, or leaks the ID', async () => {
    await expect(
      runAdapterConformanceChecks({
        ...baseFixture,
        adapter: createFakeExampleAdapter({ skipAnchorCheckInDerive: true }),
      }),
    ).rejects.toThrow(/UnsupportedAnchorError/);

    await expect(
      runAdapterConformanceChecks({
        ...baseFixture,
        adapter: createFakeExampleAdapter({ skipBrandCheckInDerive: true }),
      }),
    ).rejects.toThrow(/hand-built object/);

    await expect(
      runAdapterConformanceChecks({
        ...baseFixture,
        adapter: createFakeExampleAdapter({ leakIdInPaymentRequest: true }),
      }),
    ).rejects.toThrow(/never contain the encoded zkpay1 payment ID/);
  });

  it('rejects plain objects as VerifiedAnchor at compile time and runtime', async () => {
    const plainObject = {
      family: 'example',
      scheme: 1,
      anchor: EXPECTED_ANCHOR,
      network: EXAMPLE_NET,
      source: 'offline' as const,
      constants: { prefix: 'ex' },
    };

    expect(isVerifiedAnchor(plainObject)).toBe(false);

    // Compile-time guard: TypeScript MUST reject passing a plain object as VerifiedAnchor.
    // @ts-expect-error plain object lacks unique VerifiedAnchor symbol brand
    const typeCheckOnly = (): Promise<Deposit<FakeExampleExtras>> => validAdapter.deriveDeposit(validId, plainObject);
    expect(typeof typeCheckOnly).toBe('function');

    // Runtime guard: even if force-cast, deriveDeposit throws UnsupportedAnchorError.
    await expect(
      validAdapter.deriveDeposit(validId, plainObject as unknown as VerifiedAnchor),
    ).rejects.toThrow(UnsupportedAnchorError);

    // Mutation isolation: mutating input arrays after issueVerifiedAnchor does not affect anchor.
    const mutableAnchor = EXPECTED_ANCHOR.slice();
    const issued = issueVerifiedAnchor({
      family: 'example',
      scheme: 1,
      anchor: mutableAnchor,
      network: EXAMPLE_NET,
      source: 'offline',
      constants: {},
    });
    mutableAnchor[0] = 0x00;
    expect(issued.anchor[0]).toBe(0xaa);
    expect(isVerifiedAnchor(issued)).toBe(true);
  });

  it('routes IDs via AdapterSet and throws UnsupportedFamilyError / UnsupportedSchemeError', () => {
    const set = createAdapterSet([validAdapter]);
    expect(set.has('example')).toBe(true);
    expect(set.has(EXAMPLE_FAMILY_CODE)).toBe(true);
    expect(set.has('eip155')).toBe(false);
    expect(set.getByCode(EXAMPLE_FAMILY_CODE)).toBe(validAdapter);
    expect(set.getByFamily('example')).toBe(validAdapter);
    expect(set.forId(validId)).toBe(validAdapter);
    expect(set.list()).toEqual([validAdapter]);

    // Unknown scheme on registered family
    const unsupportedSchemeId = makeExampleId(EXPECTED_ANCHOR, 2);
    expect(() => set.forId(unsupportedSchemeId)).toThrow(UnsupportedSchemeError);
    try {
      set.forId(unsupportedSchemeId);
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ZkpayError);
      if (err instanceof UnsupportedSchemeError) {
        expect(err.code).toBe('UNSUPPORTED_SCHEME');
        expect(err.family).toBe('example');
        expect(err.scheme).toBe(2);
      }
    }

    // Unknown family
    const eip155Id = decodePayload(
      encodePayload({
        family: 0x01,
        scheme: 1,
        networkRef: hexToBytes('2105'),
        anchor: new Uint8Array(20).fill(0xa1),
        destination: new Uint8Array(20).fill(0x11),
        nonce: EXAMPLE_NONCE,
      }),
    );
    expect(() => set.forId(eip155Id)).toThrow(UnsupportedFamilyError);
    try {
      set.forId(eip155Id);
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ZkpayError);
      if (err instanceof UnsupportedFamilyError) {
        expect(err.code).toBe('UNSUPPORTED_FAMILY');
        expect(err.family).toBe('eip155');
      }
    }

    // Duplicate registration rejected
    expect(() => createAdapterSet([validAdapter, validAdapter])).toThrow(RangeError);
  });

  it.each([
    ['a token address', FAMILY_CODES.eip155, new Uint8Array(20).fill(1), true],
    ['the zero address', FAMILY_CODES.eip155, new Uint8Array(20), false],
    ['text that is not a coin type', FAMILY_CODES.sui, new TextEncoder().encode('abc'), false],
    ['anything for a family core does not know', EXAMPLE_FAMILY_CODE, new Uint8Array(3), true],
  ])('isValidAssetTerm judges %s', (_label, family, asset, valid) => {
    expect(isValidAssetTerm(family, asset)).toBe(valid);
  });

  it('exports stable error codes and canonical destination refusal codes', () => {
    const errors: readonly [ZkpayError, string][] = [
      [new IdError('ID_FORMAT', 'bad format', 'P2'), 'ID_FORMAT'],
      [new UnsupportedFamilyError('solana'), 'UNSUPPORTED_FAMILY'],
      [new UnsupportedSchemeError('eip155', 9), 'UNSUPPORTED_SCHEME'],
      [new UnsupportedAnchorError('mismatch', 'anchor-mismatch'), 'UNSUPPORTED_ANCHOR'],
      [new AddressError('ADDRESS_CHECKSUM', 'bad checksum'), 'ADDRESS_CHECKSUM'],
    ];
    for (const [err, expectedCode] of errors) {
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(ZkpayError);
      expect(err.code).toBe(expectedCode);
    }

    expect(DESTINATION_REFUSAL_CODES).toEqual({
      eip155: { rejectsNative: 'destination_rejects_native' },
      solana: {
        executable: 'destination_executable',
        tokenAccount: 'destination_token_account',
        programOwned: 'destination_program_owned',
      },
      sui: { isObject: 'destination_is_object' },
    });
  });
});
