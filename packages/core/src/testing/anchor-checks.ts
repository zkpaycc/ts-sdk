import { isVerifiedAnchor, issueVerifiedAnchor } from '../adapter-internal.js';
import { bytesEqual } from '../bytes.js';
import { UnsupportedAnchorError } from '../errors.js';
import type { FamilyName } from '../id/families/codes.js';
import { assert, check, errorOf, verifyAnchor } from './check.js';
import type { AdapterConformanceFixture, ConformanceCheck } from './fixture.js';

export function anchorChecks<F extends FamilyName, R, E extends Record<string, unknown>>(
  fixture: AdapterConformanceFixture<F, R, E>,
): readonly ConformanceCheck[] {
  const { adapter, validId, invalidAnchorId, deployment, unknownDeployment, reader } = fixture;
  const { scheme, networkRef, anchor } = validId.fields;
  return [
    check('verifies the contract of a payment id', async () => {
      const verified = await verifyAnchor(fixture);
      assert(isVerifiedAnchor(verified), 'the anchor does not come from issueVerifiedAnchor');
      assert(verified.family === adapter.family, `the family is ${verified.family}`);
      assert(verified.scheme === scheme, `the scheme is ${String(verified.scheme)}`);
      assert(bytesEqual(verified.network, networkRef), 'the anchor is for another network');
      assert(bytesEqual(verified.anchor, anchor), 'the anchor is for another contract');
    }),
    check('does not support another contract', async () => {
      const context = reader === undefined ? {} : { reader };
      const { status } = await adapter.checkAnchor(invalidAnchorId, context);
      assert(status === 'unsupported', `the other contract is "${status}"`);
    }),
    check('derives the same deposit address from the contract that the registry lists', async () => {
      const listed = issueVerifiedAnchor({
        family: adapter.family,
        scheme,
        anchor,
        network: networkRef,
        source: 'registry',
        constants: adapter.deploymentConstants(deployment),
      });
      const verified = await verifyAnchor(fixture);
      const { address } = await adapter.deriveDeposit(validId, listed);
      const expected = await adapter.deriveDeposit(validId, verified);
      assert(address === expected.address, `it is ${address} instead of ${expected.address}`);
    }),
    ...(unknownDeployment === undefined
      ? []
      : [
          check('refuses a listed contract that it does not know', async () => {
            const error = await errorOf(() => adapter.deploymentConstants(unknownDeployment));
            assert(error instanceof UnsupportedAnchorError, `it throws ${String(error)}`);
          }),
        ]),
  ];
}
