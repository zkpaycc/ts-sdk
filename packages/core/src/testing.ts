import type { DepositExtras, FamilyReader } from './adapter.js';
import type { FamilyName } from './id/families/codes.js';
import { addressChecks } from './testing/address-checks.js';
import { anchorChecks } from './testing/anchor-checks.js';
import { depositChecks } from './testing/deposit-checks.js';
import type { AdapterConformanceFixture, ConformanceCheck } from './testing/fixture.js';
import { outageChecks } from './testing/outage-checks.js';

export type {
  AdapterConformanceFixture,
  ConformanceCheck,
  ConformanceInvalidAddress,
  ConformanceToken,
  ConformanceValidAddress,
} from './testing/fixture.js';

export interface ConformanceSuiteRunner {
  it(name: string, fn: () => Promise<void>): void;
}

/** What every `FamilyAdapter` has to do, each as one check that throws when it fails. */
export function buildAdapterConformanceChecks<
  F extends FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
>(fixture: AdapterConformanceFixture<F, R, E>): readonly ConformanceCheck[] {
  return [
    ...addressChecks(fixture),
    ...anchorChecks(fixture),
    ...depositChecks(fixture),
    ...outageChecks(fixture),
  ];
}

/** Adds every check as a test, such as `defineAdapterConformanceSuite({ it }, fixture)` in Vitest. */
export function defineAdapterConformanceSuite<
  F extends FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
>(runner: ConformanceSuiteRunner, fixture: AdapterConformanceFixture<F, R, E>): void {
  for (const { name, run } of buildAdapterConformanceChecks(fixture)) runner.it(name, run);
}
