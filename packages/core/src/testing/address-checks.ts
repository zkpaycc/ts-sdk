import { isValidAssetTerm } from '../adapter-internal.js';
import { bytesEqual } from '../bytes.js';
import { AddressError } from '../errors.js';
import type { FamilyName } from '../id/families/codes.js';
import { assert, check, errorOf } from './check.js';
import type { AdapterConformanceFixture, ConformanceCheck } from './fixture.js';

export function addressChecks<F extends FamilyName, R, E extends Record<string, unknown>>({
  adapter,
  validAddresses,
  invalidAddresses,
  tokens,
}: AdapterConformanceFixture<F, R, E>): readonly ConformanceCheck[] {
  return [
    ...validAddresses.map(({ text, network, canonicalText = text }) =>
      check(`reads and writes the address ${text}`, () => {
        const bytes = adapter.parseAddress(text);
        const written = adapter.formatAddress(bytes, network);
        assert(written === canonicalText, `it writes "${written}" instead of "${canonicalText}"`);
        assert(bytesEqual(adapter.parseAddress(written), bytes), `"${written}" has other bytes`);
      }),
    ),
    ...invalidAddresses.map(({ text, expectedCode }) =>
      check(`refuses the address "${text}" as ${expectedCode}`, async () => {
        const error = await errorOf(() => adapter.parseAddress(text));
        assert(error instanceof AddressError, `it throws ${String(error)}`);
        assert(error.code === expectedCode, `the code is ${error.code}`);
      }),
    ),
    ...tokens.map(({ reference, standard }) =>
      check(`writes the ${standard} token ${reference} as an asset term`, () => {
        assert(standard in adapter.tokenStandards, `"${standard}" is not in tokenStandards`);
        const term = adapter.encodeToken(reference, standard);
        assert(isValidAssetTerm(adapter.code, term), 'no payment id can hold the asset term');
      }),
    ),
    ...[...Object.keys(adapter.tokenStandards), 'unknown'].map((standard) =>
      check(`refuses "not a token" as a token of the standard ${standard}`, async () => {
        const error = await errorOf(() => adapter.encodeToken('not a token', standard));
        assert(error instanceof AddressError, `it throws ${String(error)}`);
      }),
    ),
  ];
}
