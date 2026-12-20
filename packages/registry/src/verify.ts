import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SNAPSHOT_SHA256, SPEC_REF } from './snapshot.gen.js';

export interface VerifyOptions {
  readonly snapshotPath?: string;
  readonly expectFile?: string;
  readonly packageJsonPath?: string;
}

export interface VerifyResult {
  readonly ok: boolean;
  readonly packageVersion: string;
  readonly specTag: string;
  readonly specCommit: string;
  readonly sha256: string;
  readonly line: string;
  readonly error?: string;
}

function defaultPackageRoot(): string {
  // Works both from dist/cli.js and src/verify.ts (one level below package root).
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

export function verifyInstalledSnapshot(opts?: VerifyOptions): VerifyResult {
  const pkgRoot = defaultPackageRoot();
  const snapshotPath = opts?.snapshotPath ?? path.join(pkgRoot, 'snapshot.json');
  const pkgJsonPath = opts?.packageJsonPath ?? path.join(pkgRoot, 'package.json');

  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { readonly version?: string };
  const packageVersion = pkg.version ?? '0.0.0';

  const bytes = fs.readFileSync(snapshotPath);
  const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');

  const line = `@zkpay/registry@${packageVersion} spec=${SPEC_REF.tag}@${SPEC_REF.commit} sha256=${actualSha}`;

  if (actualSha !== SNAPSHOT_SHA256) {
    return {
      ok: false,
      packageVersion,
      specTag: SPEC_REF.tag,
      specCommit: SPEC_REF.commit,
      sha256: actualSha,
      line,
      error: `snapshot.json SHA-256 (${actualSha}) does not match bundled SNAPSHOT_SHA256 (${SNAPSHOT_SHA256})`,
    };
  }

  if (opts?.expectFile !== undefined) {
    const expected = fs.readFileSync(opts.expectFile, 'utf8').trim().toLowerCase();
    if (actualSha !== expected) {
      return {
        ok: false,
        packageVersion,
        specTag: SPEC_REF.tag,
        specCommit: SPEC_REF.commit,
        sha256: actualSha,
        line,
        error: `snapshot.json SHA-256 (${actualSha}) does not match expected hash in ${opts.expectFile} (${expected})`,
      };
    }
  }

  return {
    ok: true,
    packageVersion,
    specTag: SPEC_REF.tag,
    specCommit: SPEC_REF.commit,
    sha256: actualSha,
    line,
  };
}
