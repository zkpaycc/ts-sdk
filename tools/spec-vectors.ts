import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

const PINNED_COPY = path.join(import.meta.dirname, '..', 'spec-vectors');

function readChecksums(suite: string): ReadonlyMap<string, string> {
  const lines = readFileSync(path.join(suite, 'SHA256SUMS'), 'utf8').trim().split('\n');
  return new Map(
    lines.map((line) => {
      const [, checksum, file] = /^([0-9a-f]{64}) {2}(.+)$/.exec(line) ?? [];
      if (checksum === undefined || file === undefined) {
        throw new Error(`"${line}" is no line of a SHA256SUMS file`);
      }
      return [file, checksum];
    }),
  );
}

/**
 * Reads a suite of the spec's test vectors, by file name. Every file has to match the SHA256SUMS
 * of the suite, so that nobody changes a vector to make a test pass.
 */
export function readVectorSuite(name: string, copy = PINNED_COPY): ReadonlyMap<string, unknown> {
  const suite = path.join(copy, name);
  const checksums = readChecksums(suite);
  const files = new Set([...checksums.keys(), ...globSync('**/*.json', { cwd: suite })]);
  return new Map(
    [...files].sort().map((file) => {
      const content = readFileSync(path.join(suite, file));
      if (createHash('sha256').update(content).digest('hex') !== checksums.get(file)) {
        throw new Error(`${name}/${file} does not match the SHA256SUMS of the suite`);
      }
      return [file, JSON.parse(content.toString('utf8'))];
    }),
  );
}
