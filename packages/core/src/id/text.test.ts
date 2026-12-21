import { describe, expect, it } from 'vitest';
import { bytesEqual, hexToBytes } from '../bytes.js';
import { IdError, type IdErrorCode } from '../errors.js';
import { decodePayload, encodePayload } from './payload.js';
import {
  decodeId,
  encodeId,
  MAX_ID_TEXT_LENGTH,
  verifyBech32mGeneric,
} from './text.js';

const SAMPLES: readonly { readonly name: string; readonly payloadHex: string; readonly id: string }[] = [
  {
    name: 'eip155',
    payloadHex:
      '02010102210514a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a11411111111111111111111111111111111111111119f3a6c1e5b7d2048aa61c3f09e4d7b120114833589fcd6edb6e08f4c7c32d4f71b54bda02913020405f5e10003046955b900',
    id: 'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c',
  },
  {
    name: 'tron',
    payloadHex:
      '020201042b6653dc14a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a21422222222222222222222222222222222222222229f3a6c1e5b7d2048aa61c3f09e4d7b120114a614f803b6fd780986a42c78ec9c7f77e6ded13c020405f5e10003046955b900',
    id: 'zkpay1qgpqzpptvefac99z52329g4z52329g4z52329g4z52329gs5yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3znuaxc8jm05sy32npc0cfuntmzgq3ffs5lqpmdltcpxr2gtrcajw87alxmmgncqsyqh67zqqrq354twgq87kdwu',
  },
  {
    name: 'solana',
    payloadHex:
      '0203012045296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef020a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a3a32033333333333333333333333333333333333333333333333333333333333333339f3a6c1e5b7d2048aa61c3f09e4d7b12012100c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61020405f5e10003046955b900',
    id: 'zkpay1qgpszgz9995e3fhcu2ncfk6an727rr7z8acygxss89zxsqggnpumprr77qs28gar5w368gar5w368gar5w368gar5w368gar5w368gar5w368geqxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvenxvee7wnvredh6gzg4fsu8uy7f4a3yqfpqrr057hnhmd66w3avhek427fwscmrwlyctf0dc8y0jnqyq699awkzqsyqh67zqqrq354twgqfncdrt',
  },
  {
    name: 'tvm',
    payloadHex:
      '02040104ffffff1120a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a4a42044444444444444444444444444444444444444444444444444444444444444449f3a6c1e5b7d2048aa61c3f09e4d7b120120b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe020405f5e10003046955b900',
    id: 'zkpay1qgzqzp8llll3zg9y5jj2ff9y5jj2ff9y5jj2ff9y5jj2ff9y5jj2ff9y5jj2ff9y5ssyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3yl8fkpukmaypy25cwr7z0y67cjqystzyafjj6syjskwx0kjyun9r4ht9vkcw9ztavs9zc5dlkdcd3pmlszqszltcgqqvzxj4deqqz00sxf',
  },
  {
    name: 'sui',
    payloadHex:
      '0205010435834a8a20a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a52055555555555555555555555555555555555555555555555555555555555555559f3a6c1e5b7d2048aa61c3f09e4d7b12014e3078646261333436373265333063623036356231663933653361623535333138373638666436666566363663313539343263396637636238343665326639303065373a3a757364633a3a55534443020405f5e10003046955b900',
    id: 'zkpay1qgzszpp4sd9g5g995kj6tfd95kj6tfd95kj6tfd95kj6tfd95kj6tfd95kj6tfd955s924242424242424242424242424242424242424242424242424vl8fkpukmaypy25cwr7z0y67cjq98rq7ryvfsnxdpkxuex2vesvd3rqd34vgckvwfnv5ekzc34x5enzwphxcuxvepkvejkvd3kvvcn2wf5xf3nje3hvd3rsdpkv5exvwfsxpjnww36w4ekgce68f24x3zrqgzqta0pqqpsg624hyqqklx2aw',
  },
  {
    name: 'near',
    payloadHex:
      '020801076d61696e6e657420a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a8a80d6d65726368616e742e6e6561729f3a6c1e5b7d2048aa61c3f09e4d7b12014031373230383632386638346635643661643333663064613362626265623237666663623339386561633530316133316264366164323031316533363133336131020405f5e10003046955b900',
    id: 'zkpay1qgyqzpmdv95kumn9wss2329g4z52329g4z52329g4z52329g4z52329g4z52329g4z5232qdd4jhycmgv9h8gtnwv4sh98e6ds09klfqfz4xrslsnexhkyspgqcnwv3s8qmrywrx8q6xvdtyxeskgvenvccxgcfnvf3xyetzxgmkvenrvgenjwr9v93n2vp3vyenzcnyxeskgv3sxyck2vekxyenxcf3qgzqta0pqqpsg624hyqqas9gv0',
  },
];

// From docs/03-payment-id.md: exact T6 legacy bech32 checksum for eip155 sample
const T6_BECH32_SAMPLE =
  'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusqfqdrl6';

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

describe('bech32m text layer (ID-03)', () => {
  it('encodes and decodes all six family samples (lowercase and uppercase)', () => {
    for (const sample of SAMPLES) {
      const payload = hexToBytes(sample.payloadHex);
      const encoded = encodeId(payload);
      expect(encoded).toBe(sample.id);

      const decLower = decodeId(sample.id);
      const decUpper = decodeId(sample.id.toUpperCase());
      expect(bytesEqual(decLower.payload, payload)).toBe(true);
      expect(bytesEqual(decUpper.payload, payload)).toBe(true);
      expect(encodeId(decLower.fields)).toBe(sample.id);
    }
  });

  it('T1: accepts 832-char max-512 ID and rejects 51-char and 833-char strings', () => {
    const eip155 = decodePayload(hexToBytes(SAMPLES[0]?.payloadHex ?? ''));
    const maxPayload = encodePayload({
      ...eip155.fields,
      terms: [...eip155.fields.terms, { tag: 0x7f, value: new Uint8Array(410) }],
    });
    const maxId = encodeId(maxPayload);
    expect(maxId.length).toBe(MAX_ID_TEXT_LENGTH);
    expect(decodeId(maxId).payload.length).toBe(512);

    expectIdError(() => decodeId('a'.repeat(51)), 'ID_TEXT_LENGTH', 'T1');
    // 833 chars fails T1 before even checking case or HRP.
    expectIdError(() => decodeId(`BadHrp1${'x'.repeat(826)}`), 'ID_TEXT_LENGTH', 'T1');
  });

  it('T2: rejects mixed case even before HRP check', () => {
    const valid = SAMPLES[0]?.id ?? '';
    const mixed = `Zkpay1${valid.slice(6)}`;
    expectIdError(() => decodeId(mixed), 'ID_TEXT_CASE', 'T2');
  });

  it('T3: rejects wrong HRP or missing separator', () => {
    const valid = SAMPLES[0]?.id ?? '';
    expectIdError(() => decodeId(`other1${valid.slice(6)}`), 'ID_TEXT_HRP', 'T3');
    expectIdError(() => decodeId('q'.repeat(60)), 'ID_TEXT_HRP', 'T3');
  });

  it('T4: rejects non-bech32 alphabet characters after separator', () => {
    const valid = SAMPLES[0]?.id ?? '';
    const withB = `${valid.slice(0, 10)}b${valid.slice(11)}`;
    expectIdError(() => decodeId(withB), 'ID_TEXT_CHARSET', 'T4');
  });

  it('T5: rejects bad bech32m checksum', () => {
    const valid = SAMPLES[0]?.id ?? '';
    const last = valid.at(-1) === 'q' ? 'p' : 'q';
    const damaged = `${valid.slice(0, -1)}${last}`;
    expectIdError(() => decodeId(damaged), 'ID_TEXT_CHECKSUM', 'T5');
  });

  it('T6: distinguishes legacy bech32 checksum as ID_TEXT_BECH32', () => {
    expectIdError(() => decodeId(T6_BECH32_SAMPLE), 'ID_TEXT_BECH32', 'T6');
  });

  it('T7: rejects non-zero trailing padding bits with a valid bech32m checksum', () => {
    // 98 bytes -> 157 5-bit groups with 1 leftover padding bit. Flip that trailing bit (word 156 ^= 1)
    // and recompute a valid bech32m checksum so T1..T6 all pass and T7 fires.
    const valid = SAMPLES[0]?.id ?? '';
    const parsed = verifyBech32mGeneric(valid);
    expect(parsed?.constant).toBe('bech32m');
    const words = [...(parsed?.words ?? [])];
    const lastIdx = words.length - 1;
    words[lastIdx] = (words[lastIdx] ?? 0) ^ 1;

    // Recompute valid bech32m checksum over modified words.
    const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    const hrp = 'zkpay';
    const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    const hrpExp = [
      ...Array.from(hrp, (c) => c.charCodeAt(0) >> 5),
      0,
      ...Array.from(hrp, (c) => c.charCodeAt(0) & 31),
    ];
    let chk = 1;
    for (const v of [...hrpExp, ...words, 0, 0, 0, 0, 0, 0]) {
      const b = chk >>> 25;
      chk = ((chk & 0x1ffffff) << 5) ^ v;
      for (let i = 0; i < 5; i += 1) {
        if (((b >>> i) & 1) !== 0) chk ^= gen[i] ?? 0;
      }
    }
    const mod = ((chk >>> 0) ^ 0x2bc830a3) >>> 0;
    const cs = Array.from({ length: 6 }, (_, p) => (mod >>> (5 * (5 - p))) & 31);
    const badPadId = `zkpay1${[...words, ...cs].map((w) => alphabet[w] ?? '').join('')}`;

    expectIdError(() => decodeId(badPadId), 'ID_TEXT_PADDING', 'T7');
  });

  it('passes official BIP-350 valid and invalid bech32m test vectors', () => {
    const validBip350 = [
      'A1LQFN3A',
      'a1lqfn3a',
      'an83characterlonghumanreadablepartthatcontainsthetheexcludedcharactersbioandnumber11sg7hg6',
      'abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx',
      '11llllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllludsr8',
      'split1checkupstagehandshakeupstreamerranterredcaperredlc445v',
      '?1v759aa',
    ];
    for (const v of validBip350) {
      expect(verifyBech32mGeneric(v, 90)?.constant).toBe('bech32m');
    }

    const invalidBip350 = [
      '\x201xj0phk',
      '\x7f1g6xzxy',
      '\x801vctc34',
      'an84characterslonghumanreadablepartthatcontainsthetheexcludedcharactersbioandnumber11d6pts4',
      'qyrz8wqd2c9m',
      '1qyrz8wqd2c9m',
      'y1b0jsk6g',
      'lt1igcx5c0',
      'in1muywd',
      'mm1crxm3i',
      'au1s5cgom',
      'M1VUXWEZ',
      '16plkw9',
      '1p2gdwpf',
    ];
    for (const bad of invalidBip350) {
      const res = verifyBech32mGeneric(bad, 90);
      expect(res?.constant).not.toBe('bech32m');
    }
  });

  it('rejects Unicode Kelvin sign (U+212A) look-alikes in HRP, data part, and uppercase IDs', () => {
    const sample =
      'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c';
    expectIdError(() => decodeId(sample.replace('k', '\u212A')), 'ID_TEXT_HRP', 'T3');
    expectIdError(() => decodeId(sample.toUpperCase().replace('K', '\u212A')), 'ID_TEXT_HRP', 'T3');
    const idxK = sample.indexOf('k', 6);
    expect(idxK).toBeGreaterThanOrEqual(6);
    expectIdError(
      () => decodeId(`${sample.slice(0, idxK)}\u212A${sample.slice(idxK + 1)}`),
      'ID_TEXT_CHARSET',
      'T4',
    );
  });
});
