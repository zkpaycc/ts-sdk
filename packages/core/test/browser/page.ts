import * as core from '@zkpay/core';
import { formatChecks } from '../vectors/format-checks.js';
import type { FormatVectors } from '../vectors/format-vectors.js';

interface TestPage {
  readonly core: typeof core;
  runFormatChecks(vectors: FormatVectors): { passed: number; failures: readonly string[] };
}

declare global {
  interface Window {
    testPage: TestPage;
  }
}

window.testPage = {
  core,
  runFormatChecks(vectors) {
    const checks = formatChecks(core, vectors);
    const failures = checks.flatMap(({ name, run }) => {
      try {
        run();
        return [];
      } catch (error) {
        return [`${name}: ${String(error)}`];
      }
    });
    return { passed: checks.length - failures.length, failures };
  },
};
