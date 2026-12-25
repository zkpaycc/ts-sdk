import { describe, it } from 'vitest';
import * as core from '../../src/index.js';
import { formatChecks } from './format-checks.js';
import { readFormatVectors } from './format-vectors.js';

describe('the format vectors of the spec', () => {
  it.each(formatChecks(core, readFormatVectors()))('$name', ({ run }) => {
    run();
  });
});
