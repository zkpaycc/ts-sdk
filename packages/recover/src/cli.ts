#!/usr/bin/env node
import { RECOVER_CLI_NAME } from './index.js';

export function formatBanner(): string {
  return `${RECOVER_CLI_NAME} (v2 scaffold)`;
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  console.log(formatBanner());
}
