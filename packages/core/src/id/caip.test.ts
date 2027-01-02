import { describe, expect, it } from 'vitest';
import { hexToBytes, utf8ToBytes } from '../bytes.js';
import { fromCaip2, nativeAssetId, parseCaip10, parseCaip19, sameCaipId, toCaip10, toCaip19, toCaip2 } from './caip.js';
import { FAMILY_CODES, type KnownFamilyName } from './families/codes.js';
import type { NetworkRefMap } from './families/rules.js';

const SUI_NETWORKS: NetworkRefMap = { '35834a8a': 'sui:mainnet', '0x4c78adac': 'sui:testnet' };
const SOLANA_GENESIS = hexToBytes(
  '45296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef0',
);
const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SUI_USDC = `0x${'d'.repeat(64)}::usdc::USDC`;

describe('a network', () => {
  it.each<[KnownFamilyName, networkRef: Uint8Array, caip2: string]>([
    ['eip155', hexToBytes('01'), 'eip155:1'],
    ['eip155', hexToBytes('2105'), 'eip155:8453'],
    ['eip155', hexToBytes('aa36a7'), 'eip155:11155111'],
    ['tron', hexToBytes('2b6653dc'), 'tron:728126428'],
    ['tvm', hexToBytes('ffffff11'), 'tvm:-239'],
    ['tvm', hexToBytes('fffffffd'), 'tvm:-3'],
    ['sui', hexToBytes('35834a8a'), 'sui:mainnet'],
    ['sui', hexToBytes('4c78adac'), 'sui:testnet'],
    ['near', utf8ToBytes('mainnet'), 'near:mainnet'],
  ])('of %s with the ref %j is %s, both ways', (family, networkRef, caip2) => {
    const familyCode = FAMILY_CODES[family];
    expect(toCaip2(family, networkRef, SUI_NETWORKS)).toBe(caip2);
    expect(toCaip2(familyCode, networkRef, SUI_NETWORKS)).toBe(caip2);
    expect(fromCaip2(caip2, SUI_NETWORKS)).toEqual({ family, familyCode, networkRef });
  });

  it('of Solana has a CAIP-2 id that does not lead back to it', () => {
    expect(toCaip2('solana', SOLANA_GENESIS)).toBe(SOLANA);
    expect(fromCaip2(SOLANA)).toBeUndefined();
  });

  it.each<[string, family: string | number, networkRef: Uint8Array, NetworkRefMap?]>([
    ['a Sui network without the names', 'sui', hexToBytes('35834a8a')],
    ['a Sui network that has no name', 'sui', hexToBytes('deadbeef'), SUI_NETWORKS],
    ['a chain id with a leading zero', 'eip155', hexToBytes('0001')],
    ['a short genesis hash', 'solana', SOLANA_GENESIS.subarray(1)],
    ['a family without rules', 'aptos', Uint8Array.of(1)],
    ['a code without a family', 0x0101, Uint8Array.of(1)],
    ['a name that every object has', 'toString', Uint8Array.of(1)],
  ])('has no CAIP-2 id: %s', (_what, family, networkRef, suiNetworks) => {
    expect(toCaip2(family, networkRef, suiNetworks)).toBeUndefined();
  });

  it.each([
    '',
    'eip155',
    'eip155:',
    ':1',
    'eip155:0',
    'eip155:01',
    'eip155:0x1',
    `eip155:${(2n ** 256n).toString()}`,
    `eip155:${'9'.repeat(100_000)}`,
    'tvm:-0',
    'tvm:4294967057',
    'near:Mainnet',
    'sui:devnet',
    'aptos:1',
    'toString:1',
  ])('is not in %s', (caip2) => {
    expect(fromCaip2(caip2, SUI_NETWORKS)).toBeUndefined();
  });

  it('of Sui needs the names of the networks', () => {
    expect(fromCaip2('sui:mainnet')).toBeUndefined();
  });
});

describe('toCaip10', () => {
  it('writes an address on its network', () => {
    const address = '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1';
    expect(toCaip10('eip155', hexToBytes('2105'), address)).toBe(`eip155:8453:${address}`);
  });

  it.each([
    ['without a network', Uint8Array.of(0), '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1'],
    ['without an address', Uint8Array.of(1), ''],
  ])('writes nothing %s', (_what, networkRef, address) => {
    expect(toCaip10('eip155', networkRef, address)).toBeUndefined();
  });
});

describe('toCaip19', () => {
  it.each<[KnownFamilyName, networkRef: Uint8Array, caip19: string]>([
    ['eip155', hexToBytes('2105'), 'eip155:8453/slip44:60'],
    ['tron', hexToBytes('2b6653dc'), 'tron:728126428/slip44:195'],
    ['solana', SOLANA_GENESIS, `${SOLANA}/slip44:501`],
    ['tvm', hexToBytes('ffffff11'), 'tvm:-239/slip44:607'],
    ['sui', hexToBytes('35834a8a'), 'sui:mainnet/slip44:784'],
    ['near', utf8ToBytes('mainnet'), 'near:mainnet/slip44:397'],
  ])('writes the own coin of a %s network', (family, networkRef, caip19) => {
    expect(toCaip19(family, networkRef, undefined, SUI_NETWORKS)).toBe(caip19);
  });

  it.each<[KnownFamilyName, networkRef: Uint8Array, asset: Uint8Array, caip19: string]>([
    [
      'eip155',
      hexToBytes('2105'),
      hexToBytes('833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
      'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    ],
    [
      'tron',
      hexToBytes('2b6653dc'),
      hexToBytes('a614f803b6fd780986a42c78ec9c7f77e6ded13c'),
      'tron:728126428/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
    ],
    ['tron', hexToBytes('2b6653dc'), hexToBytes('100f4a10'), 'tron:728126428/trc10:1002000'],
    [
      'solana',
      SOLANA_GENESIS,
      hexToBytes('00c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61'),
      `${SOLANA}/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`,
    ],
    [
      'tvm',
      hexToBytes('ffffff11'),
      new Uint8Array(32).fill(0xb1),
      `tvm:-239/jetton:0:${'b1'.repeat(32)}`,
    ],
    [
      'sui',
      hexToBytes('35834a8a'),
      utf8ToBytes(SUI_USDC),
      `sui:mainnet/coin:0x${'d'.repeat(64)}%3A%3Ausdc%3A%3AUSDC`,
    ],
    ['near', utf8ToBytes('mainnet'), utf8ToBytes('usdc.near'), 'near:mainnet/nep141:usdc.near'],
  ])('writes a token of %s', (family, networkRef, asset, caip19) => {
    expect(toCaip19(family, networkRef, asset, SUI_NETWORKS)).toBe(caip19);
  });

  it.each<[string, family: string, networkRef: Uint8Array, asset: Uint8Array | undefined]>([
    ['bytes that are no asset of the family', 'eip155', Uint8Array.of(1), new Uint8Array(19)],
    ['an unknown network', 'sui', hexToBytes('deadbeef'), undefined],
    ['a family without rules', 'aptos', Uint8Array.of(1), undefined],
  ])('writes nothing for %s', (_what, family, networkRef, asset) => {
    expect(toCaip19(family, networkRef, asset, SUI_NETWORKS)).toBeUndefined();
  });
});

describe('nativeAssetId', () => {
  it.each<[KnownFamilyName, string, string]>([
    ['eip155', 'eip155:1', 'eip155:1/slip44:60'],
    ['solana', SOLANA, `${SOLANA}/slip44:501`],
    ['sui', 'sui:mainnet', 'sui:mainnet/slip44:784'],
  ])('returns the native asset id for %s on %s', (family, caip2, expected) => {
    expect(nativeAssetId(family, caip2)).toBe(expected);
  });

  it('supports numeric family codes', () => {
    expect(nativeAssetId(FAMILY_CODES.eip155, 'eip155:8453')).toBe('eip155:8453/slip44:60');
  });

  it('returns undefined for an unknown family', () => {
    expect(nativeAssetId('aptos', 'aptos:1')).toBeUndefined();
  });
});

describe('parseCaip10', () => {
  it('parses standard accounts and preserves extra colons for TON raw addresses', () => {
    expect(parseCaip10('eip155:8453:0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1')).toEqual({
      family: 'eip155',
      reference: '8453',
      chain: 'eip155:8453',
      address: '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1',
    });
    const tonAddr = `0:${'ab'.repeat(32)}`;
    expect(parseCaip10(`tvm:-239:${tonAddr}`)).toEqual({
      family: 'tvm',
      reference: '-239',
      chain: 'tvm:-239',
      address: tonAddr,
    });
  });

  it.each(['', 'eip155:1', 'eip155::0x1', ':1:0x1', 'eip155:1:'])('rejects %s', (value) => {
    expect(parseCaip10(value)).toBeNull();
  });
});

describe('parseCaip19', () => {
  it('parses native and token asset ids including colons inside Sui types', () => {
    expect(parseCaip19('eip155:8453/slip44:60')).toEqual({
      chain: 'eip155:8453',
      family: 'eip155',
      reference: '8453',
      namespace: 'slip44',
      assetRef: '60',
    });
    expect(parseCaip19('sui:mainnet/coin:0x2::sui::SUI')).toEqual({
      chain: 'sui:mainnet',
      family: 'sui',
      reference: 'mainnet',
      namespace: 'coin',
      assetRef: '0x2::sui::SUI',
    });
  });

  it.each(['', 'eip155:1', 'eip155:1/erc20:', 'eip155:1/:0x1', 'bad/erc20:0x1'])('rejects %s', (value) => {
    expect(parseCaip19(value)).toBeNull();
  });
});

describe('sameCaipId', () => {
  it('defaults to case-insensitive only for eip155 and 0x-prefixed EVM ids', () => {
    expect(sameCaipId('eip155:8453/erc20:0xAbCd', 'eip155:8453/erc20:0xabcd')).toBe(true);
    const evmAddr = '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1';
    expect(sameCaipId(evmAddr, evmAddr.toLowerCase())).toBe(true);
    expect(sameCaipId('0xAbCd', '0xabcd')).toBe(false);
    expect(sameCaipId('solana:abc/token:EPjFW', 'solana:abc/token:epjfw')).toBe(false);
    expect(sameCaipId('sui:mainnet/coin:0x2::usdc::USDC', 'sui:mainnet/coin:0x2::usdc::usdc')).toBe(false);
    expect(sameCaipId('eip155:1:0xAbCd', 'eip155:1:0xabcd', true)).toBe(false);
  });
});
