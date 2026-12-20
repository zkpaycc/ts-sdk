import { describe, expect, it } from 'vitest';
import { bytesEqual, hexToBytes, utf8ToBytes } from '../bytes.js';
import { fromCaip2, toCaip10, toCaip19, toCaip2, type SuiNetworkRefMap } from './caip.js';
import { FAMILY_CODES } from './types.js';

const SUI_TEST_MAP: SuiNetworkRefMap = {
  '35834a8a': 'sui:mainnet',
  '4c78adac': 'sui:testnet',
};

describe('CAIP-2 / CAIP-10 / CAIP-19 mapping (ID-07)', () => {
  it('maps and round-trips known network refs across all six families', () => {
    const losslessCases: readonly {
      readonly family: number;
      readonly ref: Uint8Array;
      readonly caip2: string;
    }[] = [
      { family: FAMILY_CODES.eip155, ref: hexToBytes('01'), caip2: 'eip155:1' },
      { family: FAMILY_CODES.eip155, ref: hexToBytes('2105'), caip2: 'eip155:8453' },
      { family: FAMILY_CODES.eip155, ref: hexToBytes('a4b1'), caip2: 'eip155:42161' },
      { family: FAMILY_CODES.eip155, ref: hexToBytes('0a'), caip2: 'eip155:10' },
      { family: FAMILY_CODES.eip155, ref: hexToBytes('89'), caip2: 'eip155:137' },
      { family: FAMILY_CODES.eip155, ref: hexToBytes('38'), caip2: 'eip155:56' },
      { family: FAMILY_CODES.eip155, ref: hexToBytes('aa36a7'), caip2: 'eip155:11155111' },
      { family: FAMILY_CODES.tron, ref: hexToBytes('2b6653dc'), caip2: 'tron:0x2b6653dc' },
      { family: FAMILY_CODES.tron, ref: hexToBytes('cd8690dc'), caip2: 'tron:0xcd8690dc' },
      { family: FAMILY_CODES.tvm, ref: hexToBytes('ffffff11'), caip2: 'tvm:-239' },
      { family: FAMILY_CODES.tvm, ref: hexToBytes('fffffffd'), caip2: 'tvm:-3' },
      { family: FAMILY_CODES.sui, ref: hexToBytes('35834a8a'), caip2: 'sui:mainnet' },
      { family: FAMILY_CODES.sui, ref: hexToBytes('4c78adac'), caip2: 'sui:testnet' },
      { family: FAMILY_CODES.near, ref: utf8ToBytes('mainnet'), caip2: 'near:mainnet' },
      { family: FAMILY_CODES.near, ref: utf8ToBytes('testnet'), caip2: 'near:testnet' },
    ];

    for (const c of losslessCases) {
      expect(toCaip2(c.family, c.ref, SUI_TEST_MAP)).toBe(c.caip2);
      const parsed = fromCaip2(c.caip2, SUI_TEST_MAP);
      expect(parsed?.familyCode).toBe(c.family);
      expect(bytesEqual(parsed?.networkRef ?? new Uint8Array(), c.ref)).toBe(true);
    }

    // Solana CAIP-2 truncates base58(genesisHash) to first 32 chars (one-way).
    const solMainnetGenesis = hexToBytes(
      '45296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef0',
    );
    expect(toCaip2('solana', solMainnetGenesis)).toBe('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
    expect(fromCaip2('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp')).toBeUndefined();
  });

  it('holds zero hardcoded Sui chain tables (returns undefined without map or on unknown id)', () => {
    expect(toCaip2('sui', hexToBytes('35834a8a'))).toBeUndefined();
    expect(toCaip2('sui', hexToBytes('deadbeef'), SUI_TEST_MAP)).toBeUndefined();
    expect(fromCaip2('sui:mainnet')).toBeUndefined();
    expect(fromCaip2('sui:devnet', SUI_TEST_MAP)).toBeUndefined();
  });

  it('formats CAIP-10 and CAIP-19 for native and token assets across all six families', () => {
    expect(toCaip10('eip155', hexToBytes('2105'), '0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1')).toBe(
      'eip155:8453:0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1',
    );

    // Native SLIP-44
    expect(toCaip19('eip155', hexToBytes('2105'), undefined)).toBe('eip155:8453/slip44:60');
    expect(toCaip19('tron', hexToBytes('2b6653dc'), undefined)).toBe('tron:0x2b6653dc/slip44:195');
    expect(
      toCaip19(
        'solana',
        hexToBytes('45296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef0'),
        undefined,
      ),
    ).toBe('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501');
    expect(toCaip19('tvm', hexToBytes('ffffff11'), undefined)).toBe('tvm:-239/slip44:607');
    expect(toCaip19('sui', hexToBytes('35834a8a'), undefined, SUI_TEST_MAP)).toBe(
      'sui:mainnet/slip44:784',
    );
    expect(toCaip19('near', utf8ToBytes('mainnet'), undefined)).toBe('near:mainnet/slip44:397');

    // Token assets
    expect(
      toCaip19('eip155', hexToBytes('2105'), hexToBytes('833589fcd6edb6e08f4c7c32d4f71b54bda02913')),
    ).toBe('eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
    expect(
      toCaip19('tron', hexToBytes('2b6653dc'), hexToBytes('a614f803b6fd780986a42c78ec9c7f77e6ded13c')),
    ).toBe('tron:0x2b6653dc/trc20:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
    expect(toCaip19('tron', hexToBytes('2b6653dc'), hexToBytes('100f4a10'))).toBe(
      'tron:0x2b6653dc/trc10:1002000',
    );
    expect(
      toCaip19(
        'solana',
        hexToBytes('45296998a6f8e2a784db5d9f95e18fc23f70441a1039446801089879b08c7ef0'),
        hexToBytes('00c6fa7af3bedbad3a3d65f36aabc97431b1bbe4c2d2f6e0e47ca60203452f5d61'),
      ),
    ).toBe('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
    expect(
      toCaip19(
        'tvm',
        hexToBytes('ffffff11'),
        hexToBytes('b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe'),
      ),
    ).toBe('tvm:-239/jetton:0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe');
    expect(
      toCaip19(
        'sui',
        hexToBytes('35834a8a'),
        utf8ToBytes('0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'),
        SUI_TEST_MAP,
      ),
    ).toBe(
      'sui:mainnet/coin:0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7%3A%3Ausdc%3A%3AUSDC',
    );
    expect(
      toCaip19(
        'near',
        utf8ToBytes('mainnet'),
        utf8ToBytes('17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1'),
      ),
    ).toBe('near:mainnet/nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1');
  });
});
