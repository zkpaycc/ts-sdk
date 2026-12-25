import type { FamilyName } from '../id/families/codes.js';
import { assert, check, errorOf, verifyAnchor } from './check.js';
import type { AdapterConformanceFixture, ConformanceCheck } from './fixture.js';

/** Fails whatever it is asked, like a node that nobody can reach. */
function createFailingReader(): unknown {
  return new Proxy({}, { get: () => () => Promise.reject(new Error('The node is down')) });
}

export function outageChecks<F extends FamilyName, R, E extends Record<string, unknown>>(
  fixture: AdapterConformanceFixture<F, R, E>,
): readonly ConformanceCheck[] {
  const { adapter, validId, assets } = fixture;
  const { destination, networkRef } = validId.fields;
  const reader = createFailingReader() as R;
  return [
    check('verifies no contract through a node that is down', async () => {
      const result = await adapter.checkAnchor(validId, { reader });
      const needsNoNode = result.status === 'verified' && result.anchor.source === 'offline';
      const failed = result.status === 'unchecked' && result.reason === 'reader-failed';
      assert(needsNoNode || failed, `the contract is "${result.status}"`);
    }),
    check('accepts no destination through a node that is down', async () => {
      const { status } = await adapter.checkDestination(destination, networkRef, reader);
      assert(status === 'unchecked', `the destination is "${status}"`);
    }),
    ...assets.map((asset) =>
      check(`reports no balance of ${asset.caip19} through a node that is down`, async () => {
        const deposit = await adapter.deriveDeposit(validId, await verifyAnchor(fixture));
        const error = await errorOf(() => adapter.readBalances(deposit, [asset], reader));
        assert(error instanceof Error, 'it reports a balance');
      }),
    ),
  ];
}
