import { describe, expect, it } from 'vitest';
import { exampleAdapter, exampleFixture, type ExampleAdapter } from '../test/example-adapter.js';
import { issueVerifiedAnchor } from './adapter-internal.js';
import type { VerifiedAnchor, VerifiedAnchorFields } from './adapter.js';
import { concatBytes } from './bytes.js';
import { encodeId } from './id/text.js';
import type { DecodedId } from './id/types.js';
import { buildAdapterConformanceChecks, defineAdapterConformanceSuite } from './testing.js';

async function failingChecks(defect: Partial<ExampleAdapter>): Promise<readonly string[]> {
  const adapter = { ...exampleAdapter, ...defect };
  const failed: string[] = [];
  for (const { name, run } of buildAdapterConformanceChecks({ ...exampleFixture, adapter })) {
    await run().catch(() => failed.push(name));
  }
  return failed;
}

function anchorOf({ fields }: DecodedId, source: VerifiedAnchorFields['source']): VerifiedAnchor {
  const { scheme, anchor, networkRef: network } = fields;
  return issueVerifiedAnchor({ family: 'example', scheme, anchor, network, source, constants: {} });
}

describe('an adapter for a family that core does not know', () => {
  defineAdapterConformanceSuite({ it }, exampleFixture);
});

describe('the conformance checks', () => {
  it.each<[does: string, defect: Partial<ExampleAdapter>, failing: readonly string[]]>([
    [
      'writes addresses in capitals',
      { formatAddress: (...args) => exampleAdapter.formatAddress(...args).toUpperCase() },
      [
        'reads and writes the address ex:11111111111111111111111111111111',
        'writes the deposit address like every other address',
      ],
    ],
    [
      'takes any token',
      { encodeToken: () => new Uint8Array(16) },
      [
        'refuses "not a token" as a token of the standard example',
        'refuses "not a token" as a token of the standard unknown',
      ],
    ],
    [
      'writes a token that no payment id can hold',
      {
        encodeToken: (reference, standard) =>
          concatBytes([exampleAdapter.encodeToken(reference, standard), new Uint8Array(512)]),
      },
      ['writes the example token 22222222222222222222222222222222 as an asset term'],
    ],
    [
      'verifies any contract',
      {
        checkAnchor: (id) =>
          Promise.resolve({ status: 'verified', anchor: anchorOf(id, 'offline') }),
      },
      ['does not support another contract'],
    ],
    [
      'verifies a contract that it did not read',
      {
        checkAnchor: async (id) => {
          const { status } = await exampleAdapter.checkAnchor(id);
          return status === 'verified'
            ? { status: 'verified', anchor: anchorOf(id, 'chain') }
            : { status: 'unsupported', reason: 'anchor-mismatch' };
        },
      },
      ['verifies no contract through a node that is down'],
    ],
    [
      'makes up the proof that a contract is verified',
      {
        checkAnchor: async (id) => {
          const result = await exampleAdapter.checkAnchor(id);
          return result.status === 'verified' ? { ...result, anchor: { ...result.anchor } } : result;
        },
      },
      [
        'verifies the contract of a payment id',
        'derives the same deposit address from the contract that the registry lists',
        'writes the deposit address like every other address',
        'asks the payer for the deposit address and never shows the payment id',
        'reports no balance of example:1/slip44:1 through a node that is down',
      ],
    ],
    [
      'derives another deposit from a listed contract',
      {
        deriveDeposit: async (id, anchor) => {
          const deposit = await exampleAdapter.deriveDeposit(id, anchor);
          return anchor.source === 'registry' ? { ...deposit, address: 'ex:0' } : deposit;
        },
      },
      ['derives the same deposit address from the contract that the registry lists'],
    ],
    [
      'takes any listed contract',
      { deploymentConstants: () => ({}) },
      ['refuses a listed contract that it does not know'],
    ],
    [
      'derives a deposit without looking at the anchor',
      { deriveDeposit: (id) => exampleAdapter.deriveDeposit(id, anchorOf(id, 'offline')) },
      [
        'derives no deposit from a contract verified for another payment',
        'derives no deposit from a contract that nobody verified',
      ],
    ],
    [
      'shows the payment id to the payer',
      {
        paymentRequest: ({ payload }, { address }) => ({
          kind: 'address',
          address,
          note: encodeId(payload),
        }),
      },
      ['asks the payer for the deposit address and never shows the payment id'],
    ],
    [
      'accepts a destination that it could not read',
      { checkDestination: () => Promise.resolve({ status: 'accepted' }) },
      ['accepts no destination through a node that is down'],
    ],
    [
      'reports 0 for a balance that it could not read',
      {
        readBalances: (_deposit, assets) =>
          Promise.resolve(assets.map((asset) => ({ asset, amount: 0n }))),
      },
      ['reports no balance of example:1/slip44:1 through a node that is down'],
    ],
  ])('notice an adapter that %s', async (_does, defect, failing) => {
    await expect(failingChecks(defect)).resolves.toEqual(failing);
  });
});
