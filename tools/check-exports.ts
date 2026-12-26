import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const BIN_DIR = path.join(ROOT_DIR, 'node_modules', '.bin');

/** What the command printed when it failed. */
function findFailure(command: string, args: readonly string[], cwd = ROOT_DIR): string | undefined {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd, encoding: 'utf8' });
  return status === 0 ? undefined : [error?.message, stdout, stderr].filter(Boolean).join('\n');
}

/** Checks a package as npm would serve it, so files that are missing in the tarball count too. */
function checkPackage(name: string, packDir: string): string | undefined {
  const packageDir = path.join(ROOT_DIR, 'packages', name);
  const tarball = path.join(packDir, `${name}.tgz`);
  return (
    findFailure('pnpm', ['pack', '--out', tarball], packageDir) ??
    findFailure(path.join(BIN_DIR, 'publint'), ['--strict', tarball]) ??
    findFailure(path.join(BIN_DIR, 'attw'), [tarball, '--profile', 'esm-only'])
  );
}

const packDir = mkdtempSync(path.join(tmpdir(), 'zkpay-pack-'));
try {
  for (const name of readdirSync(path.join(ROOT_DIR, 'packages')).sort()) {
    const failure = checkPackage(name, packDir);
    if (failure === undefined) {
      console.log(`OK ${name}`);
    } else {
      console.error(`FAIL ${name}\n${failure}`);
      process.exitCode = 1;
    }
  }
} finally {
  rmSync(packDir, { recursive: true, force: true });
}
