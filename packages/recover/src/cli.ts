#!/usr/bin/env node
import { runRecoverCli } from './run.js';
import { createTerminal } from './terminal.js';

void runRecoverCli(process.argv.slice(2), createTerminal(process)).then((exitCode) => {
  process.exitCode = exitCode;
});
