import { describe, expect, it } from 'vitest';
import { bytesEqual, hexToBytes } from '../bytes.js';
import { IdError, type IdErrorCode } from '../errors.js';
import { decodePayload, encodePayload, encodeTerms, FORMAT_VERSION_V2, MAX_PAYLOAD_BYTES } from './payload.js';
import { CORE_TERM_TAGS, FAMILY_CODES, type IdFields } from './types.js';

// Worked example & six sample payloads from docs/03-payment-id.md and spec/id/SPEC.md Appendix A.2
const SAMPLE_EIP155_HEX =
  '02010102210514a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a11411111111111111111111111111111111111111119f3a6c1e5b7d2048aa61c3f09e4d7b120114833589fcd6edb6e08f4c7c32d4f71b54bda02913020405f5e10003046955b900';
const SAMPLE_TRON_HEX =
  '020201042b6653dc14a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a21422222222222222222222222222222222222222229f3a6c1e5b7d2048aa61c3f09e4d7b120114a614f803b6fd780986a42c78ec9c7f77e6ded13c020405f5e10003046955b900';
const SAMPLE_SOLANA_HEX =
  '0203012045296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef020a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a32033333333333333333333333333333333333333333333333333333333333333339f3a6c1e5b7d2048aa61c3f09e4d7b12012100c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61020405f5e10003046955b900';
const SAMPLE_TVM_HEX =
  '02040104ffffff1120a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a42044444444444444444444444444444444444444444444444444444444444444449f3a6c1e5b7d2048aa61c3f09e4d7b120120b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe020405f5e10003046955b900';
const SAMPLE_SUI_HEX =
  '0205010435834a8a20a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a52055555555555555555555555555555555555555555555555555555555555555559f3a6c1e5b7d2048aa61c3f09e4d7b12014e3078646261333436373265333063623036356231663933653361623535333138373638666436666566363663313539343263396637636238343665326639303065373a3a757364633a3a55534443020405f5e10003046955b900';
const SAMPLE_NEAR_HEX =
  '020801076d61696e6e657420a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a80d6d65726368616e742e6e6561729f3a6c1e5b7d2048aa61c3f09e4d7b12014031373230383632386638346635643661643333663064613362626265623237666663623339386561633530316133316264366164323031316533363133336131020405f5e10003046955b900';

const NONCE = hexToBytes('9f3a6c1e5b7d2048aa61c3f09e4d7b12');

function expectIdError(fn: () => unknown, code: IdErrorCode, rule: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err: unknown) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(IdError);
  if (caught instanceof IdError) {
    expect(caught.code).toBe(code);
    expect(caught.rule).toBe(rule);
  }
}

function baseEip155Fields(overrides?: Partial<IdFields>): IdFields {
  return {
    family: FAMILY_CODES.eip155,
    scheme: 1,
    networkRef: hexToBytes('2105'),
    anchor: new Uint8Array(20).fill(0xa1),
    destination: new Uint8Array(20).fill(0x11),
    nonce: NONCE,
    terms: [],
    ...overrides,
  };
}

describe('payload codec (ID-02)', () => {
  it('decodes the SPEC.md worked example byte for byte', () => {
    const raw = hexToBytes(SAMPLE_EIP155_HEX);
    expect(raw.length).toBe(98);

    const decoded = decodePayload(raw);
    expect(decoded.format).toBe(FORMAT_VERSION_V2);
    expect(decoded.fields.family).toBe(0x01);
    expect(decoded.familyName).toBe('eip155');
    expect(decoded.familyKnown).toBe(true);
    expect(decoded.schemeKnown).toBe(true);
    expect(decoded.fields.scheme).toBe(1);
    expect(bytesEqual(decoded.fields.networkRef, hexToBytes('2105'))).toBe(true);
    expect(bytesEqual(decoded.fields.anchor, new Uint8Array(20).fill(0xa1))).toBe(true);
    expect(bytesEqual(decoded.fields.destination, new Uint8Array(20).fill(0x11))).toBe(true);
    expect(bytesEqual(decoded.fields.nonce, NONCE)).toBe(true);
    expect(
      bytesEqual(
        decoded.terms.asset ?? new Uint8Array(),
        hexToBytes('833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
      ),
    ).toBe(true);
    expect(decoded.terms.amount).toBe(100_000_000n);
    expect(decoded.terms.quoteExpiry).toBe(1_767_225_600n);
    expect(decoded.unknownTerms).toEqual([]);
    expect(decoded.payable).toBe(true);
    expect(bytesEqual(encodePayload(decoded.fields), raw)).toBe(true);
  });

  it('round-trips all six launch family samples byte for byte', () => {
    const samples: readonly [string, string, number][] = [
      ['eip155', SAMPLE_EIP155_HEX, 98],
      ['tron', SAMPLE_TRON_HEX, 100],
      ['solana', SAMPLE_SOLANA_HEX, 165],
      ['tvm', SAMPLE_TVM_HEX, 136],
      ['sui', SAMPLE_SUI_HEX, 182],
      ['near', SAMPLE_NEAR_HEX, 152],
    ];
    for (const [familyName, hex, expectedBytes] of samples) {
      const bytes = hexToBytes(hex);
      expect(bytes.length).toBe(expectedBytes);
      const decoded = decodePayload(bytes);
      expect(decoded.familyName).toBe(familyName);
      expect(decoded.familyKnown).toBe(true);
      expect(decoded.schemeKnown).toBe(true);
      expect(decoded.payable).toBe(true);
      expect(bytesEqual(encodePayload(decoded.fields), bytes)).toBe(true);
    }
  });

  describe('payload canonical rules P1..P12', () => {
    it('P1: accepts exact 512-byte payload and rejects 513 bytes', () => {
      const base = hexToBytes(SAMPLE_EIP155_HEX); // 98 bytes; adding tag 0x7f + 0xff + u16(410) + 410B = 98 + 1 + 3 + 410 = 512
      const maxFields: IdFields = {
        ...decodePayload(base).fields,
        terms: [
          ...decodePayload(base).fields.terms,
          { tag: 0x7f, value: new Uint8Array(410) },
        ],
      };
      const maxBytes = encodePayload(maxFields);
      expect(maxBytes.length).toBe(MAX_PAYLOAD_BYTES);
      expect(decodePayload(maxBytes).payload.length).toBe(MAX_PAYLOAD_BYTES);

      const overFields: IdFields = {
        ...decodePayload(base).fields,
        terms: [
          ...decodePayload(base).fields.terms,
          { tag: 0x7f, value: new Uint8Array(411) },
        ],
      };
      expectIdError(() => encodePayload(overFields), 'ID_TOO_LONG', 'P1');
      expectIdError(() => decodePayload(new Uint8Array(513).fill(0x02)), 'ID_TOO_LONG', 'P1');
    });

    it('P2: accepts format 0x02 and rejects 0x01 and 0x03', () => {
      const sample = hexToBytes(SAMPLE_EIP155_HEX);
      for (const badFormat of [0x00, 0x01, 0x03, 0xff]) {
        const mutated = sample.slice();
        mutated[0] = badFormat;
        expectIdError(() => decodePayload(mutated), 'ID_FORMAT', 'P2');
      }
    });

    it('P3: supports single-byte and escaped 2-byte family codes, rejects 0x00 and escaped < 0x0100', () => {
      // Escaped family 0x0100 passes.
      const escaped = encodePayload(baseEip155Fields({ family: 0x0100 }));
      expect(escaped[1]).toBe(0xff);
      expect(escaped[2]).toBe(0x01);
      expect(escaped[3]).toBe(0x00);
      const decEscaped = decodePayload(escaped);
      expect(decEscaped.fields.family).toBe(0x0100);
      expect(decEscaped.familyKnown).toBe(false);
      expect(decEscaped.familyName).toBeUndefined();

      // Family 0x00 rejected.
      const zeroFam = hexToBytes(SAMPLE_EIP155_HEX);
      zeroFam[1] = 0x00;
      expectIdError(() => decodePayload(zeroFam), 'ID_FAMILY', 'P3');

      // Escaped 0xff 0x00 0x42 (< 0x0100) rejected.
      const badEscaped = new Uint8Array([0x02, 0xff, 0x00, 0x42, ...hexToBytes(SAMPLE_EIP155_HEX).slice(2)]);
      expectIdError(() => decodePayload(badEscaped), 'ID_FAMILY', 'P3');
      expectIdError(() => encodePayload(baseEip155Fields({ family: 0x00 })), 'ID_FAMILY', 'P3');
      expectIdError(() => encodePayload(baseEip155Fields({ family: 0xff })), 'ID_FAMILY', 'P3');
    });

    it('P4: rejects scheme 0x00 and accepts unknown scheme in known family', () => {
      const zeroScheme = hexToBytes(SAMPLE_EIP155_HEX);
      zeroScheme[2] = 0x00;
      expectIdError(() => decodePayload(zeroScheme), 'ID_SCHEME', 'P4');
      expectIdError(() => encodePayload(baseEip155Fields({ scheme: 0x00 })), 'ID_SCHEME', 'P4');

      // Scheme 2 in known family eip155: networkRef still validated, anchor/dest/asset left opaque.
      const v2 = encodePayload(
        baseEip155Fields({
          scheme: 2,
          anchor: new Uint8Array([0xaa, 0xbb]),
          destination: new Uint8Array([0xcc]),
        }),
      );
      const dec = decodePayload(v2);
      expect(dec.familyKnown).toBe(true);
      expect(dec.schemeKnown).toBe(false);
      expect(dec.familyName).toBe('eip155');
    });

    it('P5: enforces length-escape boundary at 254 (1B), 255 (3B), 256 (3B) and rejects non-minimal escape', () => {
      for (const len of [254, 255, 256]) {
        const bytes = encodePayload(
          baseEip155Fields({
            terms: [{ tag: 0x7f, value: new Uint8Array(len).fill(0x42) }],
          }),
        );
        const decoded = decodePayload(bytes);
        expect(decoded.unknownTerms[0]?.value.length).toBe(len);
        // Locate term 0x7f right after the 64-byte base header (bare eip155 payload).
        expect(bytes[64]).toBe(0x7f);
        if (len === 254) {
          expect(bytes[65]).toBe(254);
          expect(bytes.length).toBe(64 + 1 + 1 + 254);
        } else {
          expect(bytes[65]).toBe(0xff);
          expect(((bytes[66] ?? 0) << 8) | (bytes[67] ?? 0)).toBe(len);
          expect(bytes.length).toBe(64 + 1 + 3 + len);
        }
      }

      // Non-minimal long form 0xff 0x00 0xfe for length 254 MUST fail P5.
      const bare = encodePayload(baseEip155Fields());
      const nonMinimal = new Uint8Array(bare.length + 1 + 3 + 254);
      nonMinimal.set(bare, 0);
      nonMinimal[bare.length] = 0x7f;
      nonMinimal[bare.length + 1] = 0xff;
      nonMinimal[bare.length + 2] = 0x00;
      nonMinimal[bare.length + 3] = 0xfe;
      expectIdError(() => decodePayload(nonMinimal), 'ID_LENGTH', 'P5');
    });

    it('P6: rejects empty, truncated destination, 15-byte nonce, and trailing partial term', () => {
      expectIdError(() => decodePayload(new Uint8Array(0)), 'ID_TRUNCATED', 'P6');
      expectIdError(() => decodePayload(new Uint8Array([0x02])), 'ID_TRUNCATED', 'P6');
      expectIdError(() => decodePayload(new Uint8Array([0x02, 0x01])), 'ID_TRUNCATED', 'P6');

      const bare = encodePayload(baseEip155Fields()); // 64 bytes
      // Truncated inside destination (cut off before 20 bytes end).
      expectIdError(() => decodePayload(bare.slice(0, 40)), 'ID_TRUNCATED', 'P6');
      // 15-byte nonce (cut off 1 byte from bare payload).
      expectIdError(() => decodePayload(bare.slice(0, 63)), 'ID_TRUNCATED', 'P6');
      // Trailing partial term (tag + declared len 4, only 2 bytes follow).
      const partialTerm = new Uint8Array([...bare, 0x02, 0x04, 0x01, 0x02]);
      expectIdError(() => decodePayload(partialTerm), 'ID_TRUNCATED', 'P6');
    });

    it('P7: rejects empty networkRef, anchor, or destination', () => {
      expectIdError(
        () => encodePayload(baseEip155Fields({ networkRef: new Uint8Array(0) })),
        'ID_FIELD_EMPTY',
        'P7',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ anchor: new Uint8Array(0) })),
        'ID_FIELD_EMPTY',
        'P7',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ destination: new Uint8Array(0) })),
        'ID_FIELD_EMPTY',
        'P7',
      );

      // Binary decode with empty destination length byte 0x00.
      const raw = new Uint8Array([
        0x02, 0x01, 0x01,
        0x01, 0x01, // networkRef = 1
        0x14, ...new Uint8Array(20).fill(0xa1),
        0x00, // empty destination
        ...NONCE,
      ]);
      expectIdError(() => decodePayload(raw), 'ID_FIELD_EMPTY', 'P7');
    });

    it('P11: rejects tag 0x00, duplicate tags, and out-of-order tags', () => {
      const bare = encodePayload(baseEip155Fields());
      expectIdError(() => decodePayload(new Uint8Array([...bare, 0x00, 0x01, 0x01])), 'ID_TERM_ORDER', 'P11');
      expectIdError(
        () => decodePayload(new Uint8Array([...bare, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02])),
        'ID_TERM_ORDER',
        'P11',
      );
      expectIdError(
        () => decodePayload(new Uint8Array([...bare, 0x03, 0x01, 0x01, 0x02, 0x01, 0x01])),
        'ID_TERM_ORDER',
        'P11',
      );
    });

    it('P12: rejects empty asset, zero/leading-zero/33-byte amount, and 0/9-byte quoteExpiry', () => {
      expectIdError(
        () => encodePayload(baseEip155Fields({ terms: [{ tag: CORE_TERM_TAGS.asset, value: new Uint8Array(0) }] })),
        'ID_TERM_VALUE',
        'P12',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ terms: [{ tag: CORE_TERM_TAGS.amount, value: new Uint8Array([0x00]) }] })),
        'ID_TERM_VALUE',
        'P12',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ terms: [{ tag: CORE_TERM_TAGS.amount, value: new Uint8Array([0x00, 0x01]) }] })),
        'ID_TERM_VALUE',
        'P12',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ terms: [{ tag: CORE_TERM_TAGS.amount, value: new Uint8Array(33).fill(0x01) }] })),
        'ID_TERM_VALUE',
        'P12',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ terms: [{ tag: CORE_TERM_TAGS.quoteExpiry, value: new Uint8Array(9).fill(0x01) }] })),
        'ID_TERM_VALUE',
        'P12',
      );
    });

    it('preserves unknown optional vs must-understand terms and unknown families', () => {
      // Known family + optional 0x7f (payable = true)
      const opt = decodePayload(
        encodePayload(baseEip155Fields({ terms: [{ tag: 0x7f, value: new Uint8Array([0xde, 0xad]) }] })),
      );
      expect(opt.payable).toBe(true);
      expect(opt.unknownTerms).toHaveLength(1);
      expect(opt.unknownTerms[0]?.mustUnderstand).toBe(false);
      expect(bytesEqual(opt.unknownTerms[0]?.value ?? new Uint8Array(), new Uint8Array([0xde, 0xad]))).toBe(true);

      // Known family + must-understand 0xff (payable = false)
      const mu = decodePayload(
        encodePayload(baseEip155Fields({ terms: [{ tag: 0xff, value: new Uint8Array([0x00]) }] })),
      );
      expect(mu.payable).toBe(false);
      expect(mu.unknownTerms[0]?.mustUnderstand).toBe(true);

      // Unknown (later) family 0x06 (aptos) named from FAMILIES table
      const aptos = decodePayload(
        encodePayload({
          family: 0x06,
          scheme: 1,
          networkRef: new Uint8Array([0x01]),
          anchor: new Uint8Array([0xaa, 0xbb]),
          destination: new Uint8Array([0xcc, 0xdd]),
          nonce: NONCE,
        }),
      );
      expect(aptos.familyKnown).toBe(false);
      expect(aptos.schemeKnown).toBe(false);
      expect(aptos.familyName).toBe('aptos');
      expect(aptos.payable).toBe(true);
    });
  });

  describe('per-family field rules F-*-1..4', () => {
    it('validates eip155 rules F-eip155-1..4', () => {
      // Palm chain id past uint32 passes F-eip155-1.
      const palm = encodePayload(baseEip155Fields({ networkRef: hexToBytes('02a15c308d') }));
      expect(decodePayload(palm).fields.networkRef.length).toBe(5);

      expectIdError(
        () => encodePayload(baseEip155Fields({ networkRef: new Uint8Array([0x00, 0x01]) })),
        'ID_NETWORK',
        'F-eip155-1',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ networkRef: new Uint8Array(33).fill(0x01) })),
        'ID_NETWORK',
        'F-eip155-1',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ anchor: new Uint8Array(19).fill(0xa1) })),
        'ID_ANCHOR',
        'F-eip155-2',
      );
      expectIdError(
        () => encodePayload(baseEip155Fields({ destination: new Uint8Array(20) })),
        'ID_DESTINATION',
        'F-eip155-3',
      );
      expectIdError(
        () =>
          encodePayload(
            baseEip155Fields({ terms: [{ tag: CORE_TERM_TAGS.asset, value: new Uint8Array(20) }] }),
          ),
        'ID_TERM_VALUE',
        'F-eip155-4',
      );
    });

    it('validates tron rules F-tron-1..4 including TRC-20 and TRC-10', () => {
      const tronBase: IdFields = {
        family: FAMILY_CODES.tron,
        scheme: 1,
        networkRef: hexToBytes('2b6653dc'),
        anchor: new Uint8Array(20).fill(0xa2),
        destination: new Uint8Array(20).fill(0x22),
        nonce: NONCE,
      };
      // Valid TRC-10 (0x10 + 1002000 = 0x0f4a10)
      const trc10 = decodePayload(
        encodePayload({ ...tronBase, terms: [{ tag: 0x01, value: hexToBytes('100f4a10') }] }),
      );
      expect(trc10.terms.asset).toEqual(hexToBytes('100f4a10'));

      expectIdError(
        () => encodePayload({ ...tronBase, networkRef: hexToBytes('002b6653dc') }),
        'ID_NETWORK',
        'F-tron-1',
      );
      expectIdError(
        () => encodePayload({ ...tronBase, anchor: new Uint8Array(21).fill(0x41) }),
        'ID_ANCHOR',
        'F-tron-2',
      );
      expectIdError(
        () => encodePayload({ ...tronBase, destination: new Uint8Array(20) }),
        'ID_DESTINATION',
        'F-tron-3',
      );
      expectIdError(
        () => encodePayload({ ...tronBase, terms: [{ tag: 0x01, value: new Uint8Array(20) }] }),
        'ID_TERM_VALUE',
        'F-tron-4',
      );
      expectIdError(
        () =>
          encodePayload({
            ...tronBase,
            terms: [{ tag: 0x01, value: new Uint8Array([0x10, ...new Uint8Array(9).fill(0x01)]) }],
          }),
        'ID_TERM_VALUE',
        'F-tron-4',
      );
    });

    it('validates solana rules F-solana-1..4', () => {
      const solBase: IdFields = {
        family: FAMILY_CODES.solana,
        scheme: 1,
        networkRef: new Uint8Array(32).fill(0x45),
        anchor: new Uint8Array(32).fill(0xa3),
        destination: new Uint8Array(32).fill(0x33),
        nonce: NONCE,
      };
      // Token-2022 prefix 0x01 passes
      const t22 = new Uint8Array(33).fill(0x77);
      t22[0] = 0x01;
      expect(decodePayload(encodePayload({ ...solBase, terms: [{ tag: 0x01, value: t22 }] })).terms.asset?.[0]).toBe(1);

      expectIdError(() => encodePayload({ ...solBase, networkRef: new Uint8Array(31).fill(1) }), 'ID_NETWORK', 'F-solana-1');
      expectIdError(() => encodePayload({ ...solBase, anchor: new Uint8Array(31).fill(1) }), 'ID_ANCHOR', 'F-solana-2');
      expectIdError(() => encodePayload({ ...solBase, destination: new Uint8Array(31).fill(1) }), 'ID_DESTINATION', 'F-solana-3');
      expectIdError(() => encodePayload({ ...solBase, destination: new Uint8Array(32) }), 'ID_DESTINATION', 'F-solana-3');
      const badProg = new Uint8Array(33).fill(0x77);
      badProg[0] = 0x02;
      expectIdError(() => encodePayload({ ...solBase, terms: [{ tag: 0x01, value: badProg }] }), 'ID_TERM_VALUE', 'F-solana-4');
      expectIdError(() => encodePayload({ ...solBase, terms: [{ tag: 0x01, value: new Uint8Array(33) }] }), 'ID_TERM_VALUE', 'F-solana-4');
    });

    it('validates tvm rules F-tvm-1..4 (memo-less 32B destination per D-154)', () => {
      const tvmBase: IdFields = {
        family: FAMILY_CODES.tvm,
        scheme: 1,
        networkRef: hexToBytes('ffffff11'),
        anchor: new Uint8Array(32).fill(0xa4),
        destination: new Uint8Array(32).fill(0x44),
        nonce: NONCE,
      };
      expect(decodePayload(encodePayload(tvmBase)).fields.destination.length).toBe(32);

      expectIdError(() => encodePayload({ ...tvmBase, networkRef: new Uint8Array(3) }), 'ID_NETWORK', 'F-tvm-1');
      expectIdError(() => encodePayload({ ...tvmBase, anchor: new Uint8Array(31).fill(1) }), 'ID_ANCHOR', 'F-tvm-2');
      expectIdError(() => encodePayload({ ...tvmBase, destination: new Uint8Array(33).fill(1) }), 'ID_DESTINATION', 'F-tvm-3');
      expectIdError(() => encodePayload({ ...tvmBase, destination: new Uint8Array(32) }), 'ID_DESTINATION', 'F-tvm-3');
      expectIdError(() => encodePayload({ ...tvmBase, terms: [{ tag: 0x01, value: new Uint8Array(31).fill(1) }] }), 'ID_TERM_VALUE', 'F-tvm-4');
      expectIdError(() => encodePayload({ ...tvmBase, terms: [{ tag: 0x01, value: new Uint8Array(32) }] }), 'ID_TERM_VALUE', 'F-tvm-4');
    });

    it('validates sui rules F-sui-1..4 including Move struct tags and native SUI ban', () => {
      const enc = new TextEncoder();
      const suiBase: IdFields = {
        family: FAMILY_CODES.sui,
        scheme: 1,
        networkRef: hexToBytes('35834a8a'),
        anchor: new Uint8Array(32).fill(0xa5),
        destination: new Uint8Array(32).fill(0x55),
        nonce: NONCE,
      };

      const validMoveTypes = [
        '0x0000000000000000000000000000000000000000000000000000000000000abc::pool::LP<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI,0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC>',
        '0x0000000000000000000000000000000000000000000000000000000000000abc::wrap::W<vector<u8>,0x0000000000000000000000000000000000000000000000000000000000000002::coin::Coin<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI>>',
      ];
      for (const coinType of validMoveTypes) {
        const bytes = encodePayload({ ...suiBase, terms: [{ tag: 0x01, value: enc.encode(coinType) }] });
        expect(decodePayload(bytes).familyName).toBe('sui');
      }

      expectIdError(() => encodePayload({ ...suiBase, networkRef: new Uint8Array(3) }), 'ID_NETWORK', 'F-sui-1');
      expectIdError(() => encodePayload({ ...suiBase, anchor: new Uint8Array(31).fill(1) }), 'ID_ANCHOR', 'F-sui-2');
      expectIdError(() => encodePayload({ ...suiBase, destination: new Uint8Array(31).fill(1) }), 'ID_DESTINATION', 'F-sui-3');
      expectIdError(() => encodePayload({ ...suiBase, destination: new Uint8Array(32) }), 'ID_DESTINATION', 'F-sui-3');

      const invalidMoveTypes = [
        // Native SUI banned in asset term
        '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI',
        // Space after comma
        '0x0000000000000000000000000000000000000000000000000000000000000abc::pool::LP<0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI, 0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC>',
        // Short address (not 64 hex)
        '0x2::coin::Coin<0x2::sui::SUI>',
        // Uppercase hex in address
        '0xDBA34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
      ];
      for (const badType of invalidMoveTypes) {
        expectIdError(
          () => encodePayload({ ...suiBase, terms: [{ tag: 0x01, value: enc.encode(badType) }] }),
          'ID_TERM_VALUE',
          'F-sui-4',
        );
      }
    });

    it('validates near rules F-near-1..4 matching near-account-id 3.0.0', () => {
      const enc = new TextEncoder();
      const nearBase: IdFields = {
        family: FAMILY_CODES.near,
        scheme: 1,
        networkRef: enc.encode('mainnet'),
        anchor: new Uint8Array(32).fill(0xa8),
        destination: enc.encode('merchant.near'),
        nonce: NONCE,
      };

      const validAccounts = [
        'merchant.near',
        'sub.merchant.testnet',
        'a1',
        '0x1234567890abcdef1234567890abcdef12345678',
        '17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1',
        'a'.repeat(63),
      ];
      for (const acct of validAccounts) {
        expect(
          decodePayload(encodePayload({ ...nearBase, destination: enc.encode(acct) })).familyName,
        ).toBe('near');
      }

      expectIdError(() => encodePayload({ ...nearBase, networkRef: enc.encode('Mainnet') }), 'ID_NETWORK', 'F-near-1');
      expectIdError(() => encodePayload({ ...nearBase, anchor: new Uint8Array(31).fill(1) }), 'ID_ANCHOR', 'F-near-2');

      const invalidAccounts = [
        '-alice.near',
        'alice.near-',
        '.alice',
        'alice..near',
        'alice-_near',
        'Alice.near',
        'a',
        'a'.repeat(65),
      ];
      for (const bad of invalidAccounts) {
        expectIdError(
          () => encodePayload({ ...nearBase, destination: enc.encode(bad) }),
          'ID_DESTINATION',
          'F-near-3',
        );
        expectIdError(
          () => encodePayload({ ...nearBase, terms: [{ tag: 0x01, value: enc.encode(bad) }] }),
          'ID_TERM_VALUE',
          'F-near-4',
        );
      }
    });
  });

  it('P13 fuzz: 100,000 random mutations never decode to a payload whose re-encode differs', () => {
    const base = hexToBytes(SAMPLE_EIP155_HEX);
    // Deterministic xorshift32 PRNG so CI is 100% reproducible.
    let state = 0x20261220;
    const nextU32 = (): number => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return state >>> 0;
    };

    let decodedOk = 0;
    for (let i = 0; i < 100_000; i += 1) {
      const mode = nextU32() % 5;
      let candidate: Uint8Array;

      if (mode === 0) {
        // Flip 1..3 random bytes
        candidate = base.slice();
        const flips = 1 + (nextU32() % 3);
        for (let f = 0; f < flips; f += 1) {
          const idx = nextU32() % candidate.length;
          candidate[idx] = (candidate[idx] ?? 0) ^ (1 + (nextU32() % 255));
        }
      } else if (mode === 1) {
        // Random prefix truncation
        const newLen = nextU32() % base.length;
        candidate = base.slice(0, newLen);
      } else if (mode === 2) {
        // Append 1..8 random bytes
        const extra = 1 + (nextU32() % 8);
        candidate = new Uint8Array(base.length + extra);
        candidate.set(base, 0);
        for (let j = 0; j < extra; j += 1) {
          candidate[base.length + j] = nextU32() & 0xff;
        }
      } else if (mode === 3) {
        // Delete 1..4 bytes at random offset
        const cut = nextU32() % base.length;
        const del = 1 + (nextU32() % 4);
        candidate = new Uint8Array([...base.slice(0, cut), ...base.slice(cut + del)]);
      } else {
        // Randomize nonce or single term byte to exercise valid-mutation round-trips too
        candidate = base.slice();
        const idx = 48 + (nextU32() % 16);
        candidate[idx] = nextU32() & 0xff;
      }

      try {
        const decoded = decodePayload(candidate);
        decodedOk += 1;
        const reencoded = encodePayload(decoded.fields);
        expect(bytesEqual(reencoded, candidate)).toBe(true);
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(IdError);
      }
    }
    // Sanity: ensure mode 4 produced plenty of valid decodes so the assertion actually ran.
    expect(decodedOk).toBeGreaterThan(15_000);
  });

  it('encodeTerms serializes canonical TLV bytes matching payload suffix even with escaped family and long fields', () => {
    const terms = [
      { tag: 0x02, value: hexToBytes('05f5e100') },
      { tag: 0x7f, value: new Uint8Array(260).fill(0xab) },
    ];
    const encoded = encodeTerms(terms);
    const payload = encodePayload({
      family: 0x0100,
      scheme: 1,
      networkRef: new Uint8Array([0x01]),
      anchor: new Uint8Array(20).fill(0xaa),
      destination: new Uint8Array(20).fill(0xbb),
      nonce: NONCE,
      terms,
    });
    expect(bytesEqual(payload.subarray(payload.length - encoded.length), encoded)).toBe(true);
    expectIdError(() => encodeTerms([{ tag: 0x02, value: new Uint8Array([1]) }, { tag: 0x01, value: new Uint8Array([1]) }]), 'ID_TERM_ORDER', 'P11');
  });
});
