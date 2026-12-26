import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readVectorSuite } from './spec-vectors.js';

const CONTENT = '{"cases":[1]}';
const CHECKSUM = createHash('sha256').update(CONTENT).digest('hex');

describe('readVectorSuite', () => {
  let copy: string;

  function write(file: string, content: string): void {
    writeFileSync(path.join(copy, 'format', file), content);
  }

  beforeEach(() => {
    copy = mkdtempSync(path.join(tmpdir(), 'spec-vectors-'));
    mkdirSync(path.join(copy, 'format', 'eip155-1'), { recursive: true });
    write('valid.json', CONTENT);
    write('eip155-1/base.json', CONTENT);
    write('SHA256SUMS', `${CHECKSUM}  valid.json\n${CHECKSUM}  eip155-1/base.json\n`);
  });

  afterEach(() => {
    rmSync(copy, { recursive: true });
  });

  it('reads every file of a suite', () => {
    expect([...readVectorSuite('format', copy)]).toEqual([
      ['eip155-1/base.json', { cases: [1] }],
      ['valid.json', { cases: [1] }],
    ]);
  });

  it('refuses a file that was changed', () => {
    write('valid.json', '{"cases":[]}');
    expect(() => readVectorSuite('format', copy)).toThrow(/valid\.json does not match/);
  });

  it('refuses a file that has no checksum', () => {
    write('new.json', CONTENT);
    expect(() => readVectorSuite('format', copy)).toThrow(/new\.json does not match/);
  });

  it('refuses a suite that lacks a file', () => {
    rmSync(path.join(copy, 'format', 'valid.json'));
    expect(() => readVectorSuite('format', copy)).toThrow(/ENOENT/);
  });

  it('refuses a suite without checksums', () => {
    rmSync(path.join(copy, 'format', 'SHA256SUMS'));
    expect(() => readVectorSuite('format', copy)).toThrow(/ENOENT/);
  });

  it('refuses checksums that it cannot read', () => {
    write('SHA256SUMS', `${CHECKSUM.slice(1)}  valid.json\n`);
    expect(() => readVectorSuite('format', copy)).toThrow(/no line of a SHA256SUMS file/);
  });

  it('refuses a suite that does not exist', () => {
    expect(() => readVectorSuite('other', copy)).toThrow(/ENOENT/);
  });
});
