import { describe, expect, it } from 'vitest';
import { MAX_PARSE_INPUT_BYTES, parse } from './parse.js';

const VALID_EIP155_ID =
  'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c';
const VALID_TRON_ID =
  'zkpay1qgpqzpptvefac99z52329g4z52329g4z52329g4z52329gs5yg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3znuaxc8jm05sy32npc0cfuntmzgq3ffs5lqpmdltcpxr2gtrcajw87alxmmgncqsyqh67zqqrq354twgq87kdwu';

describe('parse(input) dispatch (ID-03)', () => {
  it('enforces 8,192-byte UTF-8 cap before matching', () => {
    const overAscii = parse('a'.repeat(MAX_PARSE_INPUT_BYTES + 1));
    expect(overAscii.kind).toBe('error');
    if (overAscii.kind === 'error') {
      expect(overAscii.error.code).toBe('PARSE_INPUT_TOO_LONG');
    }

    // 2,731 3-byte UTF-8 chars = 8,193 bytes
    const overUtf8 = parse('€'.repeat(2_731));
    expect(overUtf8.kind).toBe('error');
    if (overUtf8.kind === 'error') {
      expect(overUtf8.error.code).toBe('PARSE_INPUT_TOO_LONG');
    }
  });

  it('Step 1: decodes bare, uppercase, and 3-line wrapped zkpay1 IDs; surfaces errors directly', () => {
    const bare = parse(`  ${VALID_EIP155_ID}  `);
    expect(bare.kind).toBe('id');
    if (bare.kind === 'id') {
      expect(bare.from).toBe('text');
      expect(bare.id.familyName).toBe('eip155');
    }

    const wrapped = `${VALID_EIP155_ID.slice(0, 55)}\r\n  ${VALID_EIP155_ID.slice(55, 110)}\t\n${VALID_EIP155_ID.slice(110)}`;
    const wrappedRes = parse(wrapped);
    expect(wrappedRes.kind).toBe('id');

    const upper = parse(VALID_EIP155_ID.toUpperCase());
    expect(upper.kind).toBe('id');

    const mixed = parse(`Zkpay1${VALID_EIP155_ID.slice(6)}`);
    expect(mixed.kind).toBe('error');
    if (mixed.kind === 'error') {
      expect(mixed.error.code).toBe('ID_TEXT_CASE');
    }

    const damaged = parse(`${VALID_EIP155_ID.slice(0, -1)}q`);
    expect(damaged.kind).toBe('error');
    if (damaged.kind === 'error') {
      expect(damaged.error.code).toBe('ID_TEXT_CHECKSUM');
    }
  });

  it('Step 2: extracts IDs from every URL route form and flags short links as needsServer', () => {
    const singleRoutes = [
      `https://pay.zkpay.cc/p/${VALID_EIP155_ID}`,
      `https://pay.zkpay.cc/#/p/${VALID_EIP155_ID}`,
      `https://example.org/P/${VALID_EIP155_ID.toUpperCase()}`,
      `https://pay.zkpay.cc/x/${VALID_EIP155_ID}`,
      `https://mirror.example/#/x/${VALID_EIP155_ID}`,
    ];
    for (const url of singleRoutes) {
      const res = parse(url);
      expect(res.kind).toBe('id');
      if (res.kind === 'id') {
        expect(res.from).toBe('url');
        expect(res.id.familyName).toBe('eip155');
      }
    }

    const hashOrder = parse(`https://pay.zkpay.cc/o#${VALID_EIP155_ID},${VALID_TRON_ID}`);
    expect(hashOrder.kind).toBe('order');
    if (hashOrder.kind === 'order') {
      expect(hashOrder.ids).toHaveLength(2);
    }

    const spaOrder = parse(`https://pay.zkpay.cc/#/o/${VALID_EIP155_ID},zkpay1bad`);
    expect(spaOrder.kind).toBe('order');
    if (spaOrder.kind === 'order') {
      expect(spaOrder.ids).toHaveLength(2);
      expect('format' in (spaOrder.ids[0] ?? {})).toBe(true);
      expect(spaOrder.ids[1]).toBeInstanceOf(Error);
    }

    // Never recursively parses nested URLs or unrelated e-commerce paths.
    expect(parse(`https://evil.test/p/${encodeURIComponent(`https://pay.zkpay.cc/p/${VALID_EIP155_ID}`)}`)).toEqual({
      kind: 'unknown',
    });
    expect(parse('https://shop.example/p/red-tshirt')).toEqual({ kind: 'unknown' });

    const solanaTxUrls = [
      `https://pay.zkpay.cc/api/solana/tx/${VALID_EIP155_ID}`,
      `solana:https://pay.zkpay.cc/api/solana/tx/${VALID_EIP155_ID}`,
    ];
    for (const url of solanaTxUrls) {
      const res = parse(url);
      expect(res.kind).toBe('id');
      if (res.kind === 'id') {
        expect(res.from).toBe('url');
        expect(res.id.familyName).toBe('eip155');
      }
    }

    expect(
      parse('https://pay.zkpay.cc/r/3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437'),
    ).toEqual({ kind: 'unknown' });

    const handleLink = parse('https://pay.zkpay.cc/o/ord_abc123');
    expect(handleLink.kind).toBe('candidates');
    if (handleLink.kind === 'candidates') {
      expect(handleLink.items[0]).toMatchObject({ kind: 'shortLink', needsServer: true });
    }
  });

  it('Step 3: recognizes chain-native payment URIs across all 6 families', () => {
    const erc681 = parse(
      'ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/transfer?address=0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1&uint256=100000000',
    );
    expect(erc681).toEqual({
      kind: 'candidates',
      items: [
        {
          kind: 'chainRequest',
          family: 'eip155',
          address: '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1',
          raw: 'ethereum:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913@8453/transfer?address=0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1&uint256=100000000',
        },
      ],
    });

    const sol = parse('solana:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v?amount=1');
    expect(sol.kind).toBe('candidates');
    if (sol.kind === 'candidates') {
      expect(sol.items[0]).toMatchObject({ kind: 'chainRequest', family: 'solana' });
    }

    const ton = parse('ton://transfer/UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ?amount=1000000000');
    expect(ton.kind).toBe('candidates');
    if (ton.kind === 'candidates') {
      expect(ton.items[0]).toMatchObject({ kind: 'chainRequest', family: 'tvm' });
    }

    const sui = parse(
      'sui:pay?receiver=0x14d6e16379a9f57be7f79f4f9e2095f97e2a81d66b66f24903d61a6c27452f95&amount=1000',
    );
    expect(sui.kind).toBe('candidates');
    if (sui.kind === 'candidates') {
      expect(sui.items[0]).toMatchObject({ kind: 'chainRequest', family: 'sui' });
    }

    const tron = parse('tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
    expect(tron.kind).toBe('candidates');
    if (tron.kind === 'candidates') {
      expect(tron.items[0]).toMatchObject({ kind: 'chainRequest', family: 'tron' });
    }

    const near = parse('near:merchant.near');
    expect(near.kind).toBe('candidates');
    if (near.kind === 'candidates') {
      expect(near.items[0]).toMatchObject({ kind: 'chainRequest', family: 'near' });
    }
  });

  it('Steps 4-6: returns all overlapping candidates in step order without guessing', () => {
    // 0x + 64 hex overlaps: EVM txHash, Sui address, digest (needsServer)
    const hex64Prefixed =
      '0x3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437';
    const resPrefixed = parse(hex64Prefixed);
    expect(resPrefixed).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['eip155'], hash: hex64Prefixed },
        { kind: 'address', family: 'sui', address: hex64Prefixed },
        { kind: 'digest', digest: hex64Prefixed.slice(2), needsServer: true },
      ],
    });

    // Bare 64 lowercase hex overlaps: TRON/TVM txHash, NEAR implicit address, digest
    const hex64Bare = '3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437';
    const resBare = parse(hex64Bare);
    expect(resBare).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'txHash', families: ['tron', 'tvm'], hash: hex64Bare },
        { kind: 'address', family: 'near', address: hex64Bare },
        { kind: 'digest', digest: hex64Bare, needsServer: true },
      ],
    });

    // Payment ref normalizes and sets needsServer
    const refRes = parse('7w3o1 z65lk');
    expect(refRes).toEqual({
      kind: 'candidates',
      items: [{ kind: 'paymentRef', ref: '7W301-Z651K', needsServer: true }],
    });

    // NEAR named account & universal 0u address
    expect(parse('merchant.near')).toEqual({
      kind: 'candidates',
      items: [{ kind: 'address', family: 'near', address: 'merchant.near' }],
    });
    expect(parse('0u1234567890abcdef1234567890abcdef12345678')).toEqual({
      kind: 'candidates',
      items: [
        { kind: 'address', family: 'near', address: '0u1234567890abcdef1234567890abcdef12345678' },
      ],
    });
  });

  it('Step 7: returns unknown for empty, unrecognized, or malformed percent-encoded URLs', () => {
    expect(parse('')).toEqual({ kind: 'unknown' });
    expect(parse('   ')).toEqual({ kind: 'unknown' });
    expect(parse('not a payment at all!')).toEqual({ kind: 'unknown' });
    expect(parse('https://pay.zkpay.cc/p/%ZZ')).toEqual({ kind: 'unknown' });
    expect(parse('https://pay.zkpay.cc/o#%E0%A4%A')).toEqual({ kind: 'unknown' });
    expect(parse('https://pay.zkpay.cc/#/o/%ZZ')).toEqual({ kind: 'unknown' });
  });
});
