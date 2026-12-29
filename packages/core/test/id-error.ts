import { expect } from 'vitest';
import { IdError, type IdErrorCode } from '../src/index.js';

export function expectIdError(run: () => unknown, code: IdErrorCode, rule?: string): void {
  expect(run).toThrow(IdError);
  expect(run).toThrow(expect.objectContaining({ code, rule }));
}
