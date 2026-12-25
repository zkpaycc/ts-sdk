import { readVectorSuite } from '../../../../tools/spec-vectors.js';
import type { IdErrorCode } from '../../src/index.js';

export interface ValidId {
  readonly name: string;
  readonly fields: {
    readonly family: number;
    readonly scheme: number;
    readonly networkRef: string;
    readonly anchor: string;
    readonly destination: string;
    readonly nonce: string;
    readonly terms: readonly { readonly tag: number; readonly value: string }[];
  };
  readonly payloadHex: string;
  readonly id: string;
  readonly digest: string;
  readonly paymentRef: string;
  readonly payable: boolean;
}

export interface Refusal {
  readonly code: IdErrorCode;
  readonly rule: string;
}

export interface RefusedId {
  readonly name: string;
  readonly payloadHex?: string;
  readonly id?: string;
  readonly expect: Refusal;
}

/** Every id that differs from this one in one letter is refused. */
export interface MistypedId {
  readonly name: string;
  readonly id: string;
  readonly substitutions: number;
  readonly expect: Refusal;
}

export interface NamedPaymentRef {
  readonly name: string;
  readonly digest?: string;
  readonly input?: string;
  readonly paymentRef: string;
}

export interface MarkedAddress {
  readonly name: string;
  readonly address: string;
  readonly groups: readonly string[];
  readonly index: number;
}

export interface FormatVectors {
  readonly valid: readonly ValidId[];
  readonly refused: readonly RefusedId[];
  readonly mistyped: readonly MistypedId[];
  readonly paymentRefs: readonly NamedPaymentRef[];
  readonly markedAddresses: readonly MarkedAddress[];
}

export function readFormatVectors(): FormatVectors {
  const suite = readVectorSuite('format');
  const casesOf = (file: string): unknown =>
    (suite.get(file) as { readonly cases: unknown }).cases;
  return {
    valid: casesOf('valid.json') as FormatVectors['valid'],
    refused: ['reject-payload.json', 'reject-family.json', 'reject-text.json'].flatMap(
      (file) => casesOf(file) as FormatVectors['refused'],
    ),
    mistyped: casesOf('mistype.json') as FormatVectors['mistyped'],
    paymentRefs: casesOf('payment-ref.json') as FormatVectors['paymentRefs'],
    markedAddresses: casesOf('marked-group.json') as FormatVectors['markedAddresses'],
  };
}
