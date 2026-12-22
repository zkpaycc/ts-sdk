import type {
  AnchorCheck,
  Deposit,
  DepositExtras,
  FamilyAdapter,
  FamilyReader,
  VerifiedAnchor,
} from './adapter.js';
import { isVerifiedAnchor } from './adapter-internal.js';
import { bytesEqual } from './bytes.js';
import {
  AddressError,
  UnsupportedAnchorError,
  type AddressErrorCode,
  type AnchorFailure,
} from './errors.js';
import { encodeId } from './id/text.js';
import type { DecodedId, FamilyName } from './id/types.js';

const VALID_ANCHOR_FAILURES: ReadonlySet<AnchorFailure> = new Set([
  'unknown-scheme',
  'anchor-mismatch',
  'network-mismatch',
  'code-mismatch',
  'upgradeable',
  'not-immutable',
  'not-deployed',
]);

export interface ConformanceValidAddress {
  readonly text: string;
  readonly network: Uint8Array;
  readonly canonicalText?: string;
}

export interface ConformanceInvalidAddress {
  readonly text: string;
  readonly expectedCode: AddressErrorCode;
}

export interface AdapterConformanceFixture<
  F extends FamilyName = FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
> {
  readonly adapter: FamilyAdapter<F, R, E>;
  /** A valid payment ID belonging to `adapter.family` and a supported scheme. */
  readonly validId: DecodedId;
  /** A second ID with a different anchor or network ref (must be rejected when paired with `validId`'s anchor). */
  readonly otherId: DecodedId;
  /** Optional ID with a mismatched/invalid anchor (expects `status: 'unsupported'`). */
  readonly invalidAnchorId?: DecodedId;
  /** Optional reader passed to `checkAnchor` for per-network families. */
  readonly reader?: R;
  readonly validAddresses: readonly ConformanceValidAddress[];
  readonly invalidAddresses: readonly ConformanceInvalidAddress[];
}

export interface ConformanceCheck {
  readonly name: string;
  readonly run: () => Promise<void>;
}

export interface ConformanceSuiteRunner {
  it(name: string, fn: () => Promise<void>): void;
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Adapter conformance failure: ${message}`);
  }
}

const VALID_UNCHECKED_REASONS: ReadonlySet<string> = new Set(['no-reader', 'reader-failed']);

function assertValidAnchorCheckShape(result: AnchorCheck, label: string): void {
  const status: string = result.status;
  if (status === 'verified') {
    const verifiedResult = result as Extract<AnchorCheck, { status: 'verified' }>;
    assert(
      isVerifiedAnchor(verifiedResult.anchor),
      `${label}: verified result must carry a branded VerifiedAnchor`,
    );
    return;
  }
  if (status === 'unsupported') {
    const unsupportedResult = result as Extract<AnchorCheck, { status: 'unsupported' }>;
    const reason: string = unsupportedResult.reason;
    assert(
      VALID_ANCHOR_FAILURES.has(reason as AnchorFailure),
      `${label}: unsupported reason "${reason}" is not a valid AnchorFailure`,
    );
    return;
  }
  if (status === 'unchecked') {
    const uncheckedResult = result as Extract<AnchorCheck, { status: 'unchecked' }>;
    const reason: string = uncheckedResult.reason;
    assert(
      VALID_UNCHECKED_REASONS.has(reason),
      `${label}: unchecked reason "${reason}" must be "no-reader" or "reader-failed"`,
    );
    return;
  }
  assert(false, `${label}: invalid AnchorCheck status "${status}"`);
}

/**
 * Builds the ordered list of conformance checks required by `SDK-02` for any `FamilyAdapter`.
 */
export function buildAdapterConformanceChecks<
  F extends FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
>(fixture: AdapterConformanceFixture<F, R, E>): readonly ConformanceCheck[] {
  const { adapter, validId, otherId, invalidAnchorId, reader, validAddresses, invalidAddresses } =
    fixture;

  async function obtainVerifiedAnchor(): Promise<VerifiedAnchor> {
    const check = await adapter.checkAnchor(
      validId,
      reader !== undefined ? { reader } : undefined,
    );
    assertValidAnchorCheckShape(check, 'checkAnchor(validId)');
    assert(
      check.status === 'verified',
      `checkAnchor(validId) must return status "verified" (got "${check.status}")`,
    );
    if (check.status !== 'verified') {
      throw new Error('unreachable');
    }
    return check.anchor;
  }

  return [
    {
      name: 'declares valid family metadata and non-empty scheme list',
      run: () => {
        assert(adapter.family.length > 0, 'adapter.family must be non-empty');
        assert(
          Number.isInteger(adapter.code) && adapter.code > 0 && adapter.code !== 0xff && adapter.code <= 0xffff,
          `adapter.code (${String(adapter.code)}) must be a valid format 0x02 family code`,
        );
        assert(adapter.schemes.length > 0, 'adapter.schemes must contain at least one scheme');
        for (const scheme of adapter.schemes) {
          assert(
            Number.isInteger(scheme) && scheme >= 1 && scheme <= 255,
            `adapter.schemes entry ${String(scheme)} must be in 1..255`,
          );
        }
        return Promise.resolve();
      },
    },
    {
      name: 'round-trips parseAddress and formatAddress on valid addresses',
      run: () => {
        assert(validAddresses.length > 0, 'fixture must supply at least one valid address');
        for (const sample of validAddresses) {
          const parsed = adapter.parseAddress(sample.text);
          assert(parsed.length > 0, `parseAddress("${sample.text}") returned empty bytes`);
          const formatted = adapter.formatAddress(parsed, sample.network);
          assert(formatted.length > 0, `formatAddress returned empty string for "${sample.text}"`);
          if (sample.canonicalText !== undefined) {
            assert(
              formatted === sample.canonicalText,
              `formatAddress returned "${formatted}", expected "${sample.canonicalText}"`,
            );
          }
          const reparsed = adapter.parseAddress(formatted);
          assert(
            bytesEqual(parsed, reparsed),
            `parseAddress(formatAddress(parseAddress("${sample.text}"))) did not preserve raw bytes`,
          );
        }
        return Promise.resolve();
      },
    },
    {
      name: 'rejects invalid addresses with AddressError and expected code',
      run: () => {
        assert(invalidAddresses.length > 0, 'fixture must supply at least one invalid address');
        for (const sample of invalidAddresses) {
          let thrown: unknown;
          try {
            adapter.parseAddress(sample.text);
          } catch (err: unknown) {
            thrown = err;
          }
          assert(
            thrown instanceof AddressError,
            `parseAddress("${sample.text}") must throw AddressError (got ${String(thrown)})`,
          );
          if (thrown instanceof AddressError) {
            assert(
              thrown.code === sample.expectedCode,
              `parseAddress("${sample.text}") threw code "${thrown.code}", expected "${sample.expectedCode}"`,
            );
          }
        }
        return Promise.resolve();
      },
    },
    {
      name: 'checkAnchor returns valid statuses and verified anchor for validId',
      run: async () => {
        const anchor = await obtainVerifiedAnchor();
        assert(
          anchor.family === adapter.family,
          `VerifiedAnchor.family "${anchor.family}" must equal adapter.family "${adapter.family}"`,
        );
        assert(
          anchor.scheme === validId.fields.scheme,
          `VerifiedAnchor.scheme ${String(anchor.scheme)} must equal validId scheme ${String(validId.fields.scheme)}`,
        );
        if (invalidAnchorId !== undefined) {
          const invalidCheck = await adapter.checkAnchor(
            invalidAnchorId,
            reader !== undefined ? { reader } : undefined,
          );
          assertValidAnchorCheckShape(invalidCheck, 'checkAnchor(invalidAnchorId)');
          assert(
            invalidCheck.status === 'unsupported',
            `checkAnchor(invalidAnchorId) must return status "unsupported" (got "${invalidCheck.status}")`,
          );
        }
      },
    },
    {
      name: 'deriveDeposit succeeds with verified anchor and matches formatAddress',
      run: async () => {
        const anchor = await obtainVerifiedAnchor();
        const deposit: Deposit<E> = await adapter.deriveDeposit(validId, anchor);
        assert(deposit.family === adapter.family, `deposit.family "${deposit.family}" mismatch`);
        assert(deposit.scheme === validId.fields.scheme, 'deposit.scheme mismatch');
        assert(deposit.raw.length > 0, 'deposit.raw must be non-empty');
        const expectedAddress = adapter.formatAddress(deposit.raw, validId.fields.networkRef);
        assert(
          deposit.address === expectedAddress,
          `deposit.address "${deposit.address}" must match formatAddress(deposit.raw) "${expectedAddress}"`,
        );
      },
    },
    {
      name: 'deriveDeposit refuses a VerifiedAnchor verified for a different ID',
      run: async () => {
        const anchor = await obtainVerifiedAnchor();
        assert(
          !bytesEqual(validId.fields.anchor, otherId.fields.anchor) ||
            !bytesEqual(validId.fields.networkRef, otherId.fields.networkRef) ||
            validId.fields.scheme !== otherId.fields.scheme,
          'fixture otherId must differ from validId in anchor, networkRef, or scheme',
        );
        let thrown: unknown;
        try {
          await adapter.deriveDeposit(otherId, anchor);
        } catch (err: unknown) {
          thrown = err;
        }
        assert(
          thrown instanceof UnsupportedAnchorError,
          `deriveDeposit(otherId, validAnchor) must throw UnsupportedAnchorError (got ${String(thrown)})`,
        );
      },
    },
    {
      name: 'deriveDeposit refuses a hand-built plain object cast as VerifiedAnchor',
      run: async () => {
        const anchor = await obtainVerifiedAnchor();
        const forgedPlain = {
          family: anchor.family,
          scheme: anchor.scheme,
          anchor: anchor.anchor.slice(),
          network: anchor.network.slice(),
          source: anchor.source,
          constants: { ...anchor.constants },
        } as unknown as VerifiedAnchor;

        let thrown: unknown;
        try {
          await adapter.deriveDeposit(validId, forgedPlain);
        } catch (err: unknown) {
          thrown = err;
        }
        assert(
          thrown instanceof UnsupportedAnchorError,
          `deriveDeposit with hand-built object must throw UnsupportedAnchorError (got ${String(thrown)})`,
        );
      },
    },
    {
      name: 'paymentRequest targets deposit address and enforces D-24 / D-184',
      run: async () => {
        const anchor = await obtainVerifiedAnchor();
        const deposit = await adapter.deriveDeposit(validId, anchor);
        const req = adapter.paymentRequest(validId, deposit);
        assert(
          req.address === deposit.address,
          `paymentRequest.address "${req.address}" must equal deposit.address "${deposit.address}"`,
        );
        const idText = encodeId(validId.payload);
        if (req.kind === 'server') {
          assert(
            req.endpointPath.endsWith(`/${idText}`),
            `server paymentRequest.endpointPath must end with canonical payment ID (D-184)`,
          );
        } else {
          const serialized = JSON.stringify(req).toLowerCase();
          assert(
            !serialized.includes(idText.toLowerCase()),
            'on-chain paymentRequest URI/address must never contain the encoded zkpay1 payment ID (D-24)',
          );
        }
      },
    },
  ];
}

/**
 * Executes every adapter conformance check sequentially and throws on the first failure.
 */
export async function runAdapterConformanceChecks<
  F extends FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
>(fixture: AdapterConformanceFixture<F, R, E>): Promise<void> {
  const checks = buildAdapterConformanceChecks(fixture);
  for (const check of checks) {
    await check.run();
  }
}

/**
 * Registers every adapter conformance check inside a test runner (e.g. Vitest's `it`).
 */
export function defineAdapterConformanceSuite<
  F extends FamilyName,
  R = FamilyReader<F>,
  E extends Record<string, unknown> = DepositExtras,
>(runner: ConformanceSuiteRunner, fixture: AdapterConformanceFixture<F, R, E>): void {
  const checks = buildAdapterConformanceChecks(fixture);
  for (const check of checks) {
    runner.it(check.name, check.run);
  }
}
