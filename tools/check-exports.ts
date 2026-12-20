import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function runStep(
  cmd: string,
  args: readonly string[],
  cwd: string,
): { readonly ok: boolean; readonly output: string } {
  const result = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = [result.stdout, result.stderr]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join('\n');
  return {
    ok: result.error === undefined && result.status === 0,
    output: result.error !== undefined ? `${result.error.message}\n${output}` : output,
  };
}

function resolvePnpmCommand(): { readonly cmd: string; readonly prefixArgs: readonly string[] } {
  const npmExecPath = process.env['npm_execpath'];
  if (npmExecPath !== undefined && npmExecPath.includes('pnpm')) {
    if (/\.[cm]?js$/i.test(npmExecPath)) {
      return { cmd: process.execPath, prefixArgs: [npmExecPath] };
    }
    return { cmd: npmExecPath, prefixArgs: [] };
  }
  return { cmd: 'pnpm', prefixArgs: [] };
}

function runCli(): void {
  const rootDir = process.cwd();
  const packagesDir = path.join(rootDir, 'packages');
  const publintBin = path.join(rootDir, 'node_modules', '.bin', 'publint');
  const attwBin = path.join(rootDir, 'node_modules', '.bin', 'attw');
  const pnpm = resolvePnpmCommand();

  const pkgDirs = fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(packagesDir, d.name))
    .sort();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-pack-'));
  let hasFailure = false;

  try {
    for (const pkgDir of pkgDirs) {
      const rel = path.relative(rootDir, pkgDir);
      const packDir = path.join(tmpDir, path.basename(pkgDir));
      fs.mkdirSync(packDir, { recursive: true });

      const pack = runStep(
        pnpm.cmd,
        [...pnpm.prefixArgs, 'pack', '--pack-destination', packDir],
        pkgDir,
      );
      if (!pack.ok) {
        console.error(`FAIL pnpm pack ${rel}:\n${pack.output}`);
        hasFailure = true;
        continue;
      }

      const tarballs = fs.readdirSync(packDir).filter((f) => f.endsWith('.tgz'));
      const tarballName = tarballs[0];
      if (tarballName === undefined) {
        console.error(`FAIL pnpm pack ${rel}: no .tgz produced in ${packDir}`);
        hasFailure = true;
        continue;
      }
      const tarballPath = path.join(packDir, tarballName);

      const pub = runStep(publintBin, ['--strict', tarballPath], rootDir);
      if (!pub.ok) {
        console.error(`FAIL publint ${rel}:\n${pub.output}`);
        hasFailure = true;
      } else {
        console.log(`OK publint ${rel}`);
      }

      const attw = runStep(attwBin, [tarballPath, '--profile', 'esm-only'], rootDir);
      if (!attw.ok) {
        console.error(`FAIL attw ${rel}:\n${attw.output}`);
        hasFailure = true;
      } else {
        console.log(`OK attw ${rel}`);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  if (hasFailure) {
    process.exitCode = 1;
  }
}

const currentFile = fileURLToPath(import.meta.url);
const entryArg = process.argv[1];
if (entryArg !== undefined && path.resolve(entryArg) === currentFile) {
  runCli();
}
