import { describe, expect, it } from 'vitest';
import { isCanonicalSuiStructTag } from './move-type.js';

const PACKAGE = `0x${'abc'.padStart(64, '0')}`;
const SUI = `0x${'2'.padStart(64, '0')}::sui::SUI`;

describe('isCanonicalSuiStructTag', () => {
  it.each([
    SUI,
    `${PACKAGE}::_pool::LP_2`,
    `${PACKAGE}::pool::LP<${SUI},${PACKAGE}::usdc::USDC>`,
    `${PACKAGE}::wrap::W<vector<u8>,${PACKAGE}::coin::Coin<${SUI}>>`,
    `${PACKAGE}::wrap::W<bool,u8,u16,u32,u64,u128,u256,address,signer>`,
    `${PACKAGE}::wrap::W<vector<vector<${SUI}>>>`,
  ])('accepts %s', (type) => {
    expect(isCanonicalSuiStructTag(type)).toBe(true);
  });

  it.each([
    ['nothing', ''],
    ['a shortened address', '0x2::sui::SUI'],
    ['an address in capitals', `${PACKAGE.replace('abc', 'ABC')}::usdc::USDC`],
    ['a type that is no struct', 'vector<u8>'],
    ['a module without a type', `${PACKAGE}::usdc`],
    ['a name that starts with a digit', `${PACKAGE}::usdc::1USDC`],
    ['a space after a comma', `${PACKAGE}::pool::LP<${SUI}, ${SUI}>`],
    ['a comma without a type', `${PACKAGE}::pool::LP<${SUI},>`],
    ['no type between the brackets', `${PACKAGE}::pool::LP<>`],
    ['an open bracket', `${PACKAGE}::pool::LP<${SUI}`],
    ['an unknown primitive', `${PACKAGE}::wrap::W<u512>`],
    ['a primitive with more letters', `${PACKAGE}::wrap::W<u8x>`],
    ['text after the type', `${SUI} `],
    ['a line break after the type', `${SUI}\n`],
  ])('refuses %s', (_what, type) => {
    expect(isCanonicalSuiStructTag(type)).toBe(false);
  });
});
