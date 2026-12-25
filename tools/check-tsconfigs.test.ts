import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkTsconfigs } from './check-tsconfigs.ts';

const STRICT = {
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  noImplicitOverride: true,
  noPropertyAccessFromIndexSignature: true,
  noImplicitReturns: true,
  noFallthroughCasesInSwitch: true,
};

describe('checkTsconfigs', () => {
  let rootDir: string;

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'zkpay-tsconfigs-'));
    writeFileSync(path.join(rootDir, 'index.ts'), 'export {};');
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  const write = (file: string, config: unknown): void => {
    mkdirSync(path.dirname(path.join(rootDir, file)), { recursive: true });
    writeFileSync(path.join(rootDir, file), JSON.stringify(config));
  };
  const check = () => Object.fromEntries(checkTsconfigs(rootDir));

  it('accepts a config with every strict flag', () => {
    write('tsconfig.json', { compilerOptions: STRICT });
    expect(check()).toEqual({ 'tsconfig.json': [] });
  });

  it('reads what a config inherits', () => {
    write('tsconfig.base.json', { compilerOptions: STRICT });
    write('tsconfig.json', { extends: './tsconfig.base.json' });
    expect(check()['tsconfig.json']).toEqual([]);
  });

  it('names a flag that is missing', () => {
    write('tsconfig.json', { compilerOptions: { ...STRICT, noImplicitReturns: undefined } });
    expect(check()['tsconfig.json']).toEqual(['noImplicitReturns']);
  });

  it('names a part of strict that is turned off', () => {
    write('tsconfig.json', { compilerOptions: { ...STRICT, strictNullChecks: false } });
    expect(check()['tsconfig.json']).toEqual(['strictNullChecks']);
  });

  it('leaves out installed packages and builds', () => {
    write('node_modules/some-package/tsconfig.json', {});
    write('dist/tsconfig.json', {});
    expect(check()).toEqual({});
  });
});
