import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getSnapshot, SNAPSHOT_SHA256, SPEC_REF } from './index.js';

export interface Verification {
  /** What is installed, on one line for a CI log. */
  readonly installed: string;
  readonly problems: readonly string[];
}

const packageFile = (name: string): string =>
  readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

/** Compares the data that the lookups read and the file beside them with the hash that was released. */
export function verifyInstalledSnapshot(expectedSha256: string = SNAPSHOT_SHA256): Verification {
  const { version } = JSON.parse(packageFile('package.json')) as { readonly version: string };
  const sha256 = hash('sha256', JSON.stringify(getSnapshot()));
  const hashes = {
    'the bundled registry data': sha256,
    'snapshot.json': hash('sha256', packageFile('snapshot.json')),
    'SNAPSHOT_SHA256': SNAPSHOT_SHA256,
  };
  return {
    installed: `@zkpay/registry@${version} spec=${SPEC_REF.tag}@${SPEC_REF.commit} sha256=${sha256}`,
    problems: Object.entries(hashes)
      .filter(([, actual]) => actual !== expectedSha256)
      .map(([name, actual]) => `${name}: expected sha256 ${expectedSha256}, got ${actual}`),
  };
}
