import path from 'node:path';
import { expect, test } from '@playwright/test';
import type {} from './page.js';
import * as core from '../../src/index.js';
import { formatChecks } from '../vectors/format-checks.js';
import { readFormatVectors } from '../vectors/format-vectors.js';

test.beforeEach(async ({ page }) => {
  await page.addScriptTag({ path: path.join(import.meta.dirname, '.out', 'page.js') });
});

test('the format vectors of the spec hold', async ({ page }) => {
  const vectors = readFormatVectors();
  const result = await page.evaluate((all) => window.testPage.runFormatChecks(all), vectors);
  expect(result).toEqual({ passed: formatChecks(core, vectors).length, failures: [] });
});

test('every nonce is another one', async ({ page }) => {
  const nonces = await page.evaluate(() =>
    Array.from({ length: 100 }, () => window.testPage.core.randomNonce().join()),
  );
  expect(new Set(nonces).size).toBe(100);
});
