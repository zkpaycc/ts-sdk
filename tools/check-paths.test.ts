import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findHomePaths } from './check-paths.ts';

const MAC_HOME = ['', 'Users', 'alice', ''].join('/');
const LINUX_HOME = ['', 'home', 'alice', ''].join('/');
const WINDOWS_HOME = ['C:', 'Users', 'Alice Smith', ''].join('\\');

describe('findHomePaths', () => {
  let rootDir: string;

  const git = (...args: readonly string[]): void => {
    execFileSync('git', args, { cwd: rootDir });
  };
  const track = (file: string, content: string): void => {
    writeFileSync(path.join(rootDir, file), content);
    git('add', '--force', file);
  };

  beforeEach(() => {
    rootDir = mkdtempSync(path.join(tmpdir(), 'zkpay-paths-'));
    git('init', '--quiet');
  });

  afterEach(() => {
    rmSync(rootDir, { recursive: true, force: true });
  });

  it.each([
    ['macOS', `${MAC_HOME}code/app.ts`],
    ['Linux', `file:${LINUX_HOME}key.json`],
    ['Windows', `${WINDOWS_HOME}code`],
    ['Windows, escaped in JSON', JSON.stringify({ cwd: `${WINDOWS_HOME}code` })],
  ])('names the file and line of a home directory on %s', (_system, line) => {
    track('notes.md', `first line\n${line}\n`);
    expect(findHomePaths(rootDir)).toEqual(['notes.md:2']);
  });

  it('names every line and every file', () => {
    track('a.md', `${MAC_HOME}one\n${LINUX_HOME}two\n`);
    track('b c.md', `${MAC_HOME}three\n`);
    expect(findHomePaths(rootDir)).toEqual(['a.md:1', 'a.md:2', 'b c.md:1']);
  });

  it('accepts paths that name nobody', () => {
    track(
      'notes.md',
      '/Users/<name>/code\n/home/$USER/code\n~/code\n/usr/local/bin\nsrc/home/pages/index.ts\n',
    );
    expect(findHomePaths(rootDir)).toEqual([]);
  });

  it('leaves out binary files', () => {
    track('program.so', `\0${LINUX_HOME}.cargo/registry\n`);
    expect(findHomePaths(rootDir)).toEqual([]);
  });

  it('leaves out files that git does not track', () => {
    writeFileSync(path.join(rootDir, 'local.log'), `${MAC_HOME}code\n`);
    expect(findHomePaths(rootDir)).toEqual([]);
  });

  it('throws outside a git repository, where it would find nothing', () => {
    rmSync(path.join(rootDir, '.git'), { recursive: true });
    expect(() => findHomePaths(rootDir)).toThrow(/git grep/);
  });
});
