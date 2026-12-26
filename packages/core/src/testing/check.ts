import type { DepositExtras, FamilyReader, VerifiedAnchor } from '../adapter.js';
import type { FamilyName } from '../id/families/codes.js';
import type { AdapterConformanceFixture, ConformanceCheck } from './fixture.js';

export function check(name: string, run: () => void | Promise<void>): ConformanceCheck {
  return {
    name,
    run: async () => {
      await run();
    },
  };
}

export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Adapter conformance failure: ${message}`);
}

export async function errorOf(action: () => unknown): Promise<unknown> {
  try {
    await action();
    return undefined;
  } catch (error) {
    return error;
  }
}

export async function verifyAnchor<
  F extends FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
>({ adapter, validId, reader }: AdapterConformanceFixture<F, R, E>): Promise<VerifiedAnchor> {
  const check = await adapter.checkAnchor(validId, reader === undefined ? {} : { reader });
  assert(check.status === 'verified', `the contract of validId is "${check.status}", not verified`);
  return check.anchor;
}
