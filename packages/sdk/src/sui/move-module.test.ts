import { fromBase64 } from '@mysten/sui/utils';
import { bytesToHex } from '@zkpay/core/bytes';
import { describe, expect, it } from 'vitest';
import { patchMoveModuleSelfAddress } from './move-module.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';

const COMPILED = fromBase64(SUI_1_SCHEME.modulesBase64[0] ?? '');
const PACKAGE_ID = new Uint8Array(32).fill(0xaa);
const ZEROS = '00'.repeat(32);

describe('patchMoveModuleSelfAddress', () => {
  it('fills in the address of the module and leaves the zero address that the code compares with', () => {
    const [before, after] = [COMPILED, patchMoveModuleSelfAddress(COMPILED, PACKAGE_ID)].map(bytesToHex);

    expect(before?.split(ZEROS)).toHaveLength(3);
    expect(after?.split('aa'.repeat(32))).toHaveLength(2);
    expect(after?.replace('aa'.repeat(32), ZEROS)).toBe(before);
  });

  it('does not change the module that it was given', () => {
    const module = COMPILED.slice();
    patchMoveModuleSelfAddress(module, PACKAGE_ID);
    expect(module).toEqual(COMPILED);
  });

  it.each([
    ['nothing', new Uint8Array()],
    ['no Move module', COMPILED.with(0, 0)],
    ['a module that is cut off', COMPILED.subarray(0, 12)],
    ['a module without its tables', COMPILED.with(8, 0)],
    ['a module that has its address', patchMoveModuleSelfAddress(COMPILED, PACKAGE_ID)],
  ])('refuses %s', (_name, module) => {
    expect(() => patchMoveModuleSelfAddress(module, PACKAGE_ID)).toThrow(
      'Not a compiled Move module that still waits for its address',
    );
  });

  it('refuses a package id of another length', () => {
    expect(() => patchMoveModuleSelfAddress(COMPILED, new Uint8Array(20))).toThrow('32 bytes');
  });
});
