#!/usr/bin/env node
import { runRecoverCli } from './index.js';

void runRecoverCli(process.argv.slice(2)).then(
  (result) => {
    process.exitCode = result.exitCode;
  },
  (err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  },
);
