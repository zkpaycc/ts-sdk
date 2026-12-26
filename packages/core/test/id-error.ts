import { expect } from 'vitest';
import { IdError, type IdErrorCode } from '../src/index.js';

/** The `code` and `rule` are what other implementations of the spec have to report as well. */
export function expectIdError(run: () => unknown, code: IdErrorCode, rule?: string): void {
  expect(run).toThrow(IdError);
  expect(run).toThrow(expect.objectContaining({ code, rule }));
}
