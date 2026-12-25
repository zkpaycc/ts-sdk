#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { verifyInstalledSnapshot } from './verify.js';

const USAGE = 'Usage: zkpay-registry verify [--expect <file with the sha256>]';

function readExpectedSha256(args: readonly string[]): string | undefined {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { expect: { type: 'string' } },
  });
  if (positionals.join(' ') !== 'verify') throw new Error(USAGE);
  return values.expect === undefined
    ? undefined
    : readFileSync(values.expect, 'utf8').trim().toLowerCase();
}

try {
  const { installed, problems } = verifyInstalledSnapshot(readExpectedSha256(process.argv.slice(2)));
  console.log(installed);
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
