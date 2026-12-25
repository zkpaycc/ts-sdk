import { UnsupportedAnchorError } from '../errors.js';
import type { FamilyName } from '../id/families/codes.js';
import { encodeId } from '../id/text.js';
import { assert, check, errorOf, verifyAnchor } from './check.js';
import type { AdapterConformanceFixture, ConformanceCheck } from './fixture.js';

export function depositChecks<F extends FamilyName, R, E extends Record<string, unknown>>(
  fixture: AdapterConformanceFixture<F, R, E>,
): readonly ConformanceCheck[] {
  const { adapter, validId, otherId } = fixture;
  return [
    check('writes the deposit address like every other address', async () => {
      const deposit = await adapter.deriveDeposit(validId, await verifyAnchor(fixture));
      const written = adapter.formatAddress(deposit.raw, validId.fields.networkRef);
      assert(deposit.family === adapter.family, `the family is ${deposit.family}`);
      assert(deposit.scheme === validId.fields.scheme, `the scheme is ${String(deposit.scheme)}`);
      assert(deposit.address === written, `${deposit.address} is not ${written}`);
    }),
    check('derives no deposit from a contract verified for another payment', async () => {
      const anchor = await verifyAnchor(fixture);
      const error = await errorOf(() => adapter.deriveDeposit(otherId, anchor));
      assert(error instanceof UnsupportedAnchorError, `it throws ${String(error)}`);
    }),
    check('derives no deposit from a contract that nobody verified', async () => {
      const unverified = { ...(await verifyAnchor(fixture)) };
      const error = await errorOf(() => adapter.deriveDeposit(validId, unverified));
      assert(error instanceof UnsupportedAnchorError, `it throws ${String(error)}`);
    }),
    check('asks the payer for the deposit address and never shows the payment id', async () => {
      const deposit = await adapter.deriveDeposit(validId, await verifyAnchor(fixture));
      const request = adapter.paymentRequest(validId, deposit);
      assert(request.address === deposit.address, `it asks for ${request.address}`);
      const written = JSON.stringify(request).toLowerCase();
      assert(!written.includes(encodeId(validId.payload)), 'the request holds the payment id');
    }),
  ];
}
