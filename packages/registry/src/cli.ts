#!/usr/bin/env node
import path from 'node:path';
import { verifyInstalledSnapshot } from './verify.js';

function main(): void {
  const args = process.argv.slice(2);
  const subcommand = args[0];

  if (subcommand !== 'verify') {
    console.error('Usage: zkpay-registry verify [--expect <sha256-file>] [--snapshot <path>]');
    process.exitCode = 1;
    return;
  }

  let expectFile: string | undefined;
  let snapshotPath: string | undefined;

  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i];
    const next = args[i + 1];
    if (arg === '--expect' && next !== undefined) {
      expectFile = path.resolve(next);
      i += 1;
    } else if (arg === '--snapshot' && next !== undefined) {
      snapshotPath = path.resolve(next);
      i += 1;
    } else {
      console.error(`Unknown or incomplete option: "${String(arg)}"`);
      process.exitCode = 1;
      return;
    }
  }

  const res = verifyInstalledSnapshot({
    ...(expectFile !== undefined ? { expectFile } : {}),
    ...(snapshotPath !== undefined ? { snapshotPath } : {}),
  });

  if (!res.ok) {
    console.error(`FAIL ${res.line}: ${res.error ?? 'verification failed'}`);
    process.exitCode = 1;
    return;
  }

  console.log(res.line);
}

main();
