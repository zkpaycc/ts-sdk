import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export interface VectorSuite {
  readonly name: string;
  readonly vectorDir: string;
  readonly runnerTestFile: string;
}

export function resolveVectorsRoot(rootDir: string): {
  readonly source: 'submodule' | 'vendored';
  readonly dir: string;
} {
  const submoduleDir = path.join(rootDir, 'spec', 'vectors');
  if (fs.existsSync(submoduleDir) && fs.readdirSync(submoduleDir).length > 0) {
    return { source: 'submodule', dir: submoduleDir };
  }
  return { source: 'vendored', dir: path.join(rootDir, 'spec-vectors') };
}

export function verifySuiteChecksums(suiteDir: string): number {
  const sumsFile = path.join(suiteDir, 'SHA256SUMS');
  if (!fs.existsSync(sumsFile)) {
    return 0;
  }
  const lines = fs
    .readFileSync(sumsFile, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  let verified = 0;
  for (const line of lines) {
    const match = /^([0-9a-f]{64})\s+(.+)$/.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) {
      throw new Error(`Malformed SHA256SUMS line in ${sumsFile}: "${line}"`);
    }
    const expectedHash = match[1];
    const relPath = match[2];
    const filePath = path.join(suiteDir, relPath);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing vector file listed in ${sumsFile}: ${relPath}`);
    }
    const actualHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    if (actualHash !== expectedHash) {
      throw new Error(
        `SHA-256 mismatch for ${filePath}: expected ${expectedHash}, got ${actualHash}`,
      );
    }
    verified += 1;
  }
  return verified;
}

function runCli(): void {
  const rootDir = process.cwd();
  const { source, dir: vectorsRoot } = resolveVectorsRoot(rootDir);
  if (!fs.existsSync(vectorsRoot)) {
    throw new Error(`Spec vectors directory not found at ${vectorsRoot}`);
  }

  const knownRunners: readonly { readonly suite: string; readonly testPath: string }[] = [
    { suite: 'format', testPath: 'packages/core/test/vectors/format.test.ts' },
    { suite: 'deposit', testPath: 'packages/sdk/test/vectors/deposit.test.ts' },
    { suite: 'webhooks', testPath: 'packages/sdk/test/vectors/webhooks.test.ts' },
  ];

  const vitestBin = path.join(rootDir, 'node_modules', '.bin', 'vitest');
  let executedSuites = 0;

  for (const entry of knownRunners) {
    const suiteDir = path.join(vectorsRoot, entry.suite);
    const runnerAbs = path.join(rootDir, entry.testPath);
    if (!fs.existsSync(suiteDir)) {
      console.log(`SKIP spec vectors "${entry.suite}" (not yet populated in ${source} ${vectorsRoot})`);
      continue;
    }
    const checked = verifySuiteChecksums(suiteDir);
    if (!fs.existsSync(runnerAbs)) {
      console.log(`SKIP spec vectors "${entry.suite}" (no runner at ${entry.testPath})`);
      continue;
    }

    const result = spawnSync(vitestBin, ['run', entry.testPath], {
      cwd: rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        ZKPAY_SPEC_VECTORS_DIR: vectorsRoot,
      },
    });
    if (result.error !== undefined) {
      throw result.error;
    }
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      return;
    }
    console.log(
      `OK spec vectors "${entry.suite}" (${source}, ${String(checked)} checksum(s) verified)`,
    );
    executedSuites += 1;
  }

  console.log(
    `OK: spec vector check completed (source=${source}, suites executed=${String(executedSuites)})`,
  );
}

const currentFile = fileURLToPath(import.meta.url);
const entryArg = process.argv[1];
if (entryArg !== undefined && path.resolve(entryArg) === currentFile) {
  runCli();
}
