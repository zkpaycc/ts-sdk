import { bytesToHex, hexToBytes } from '../../src/bytes.js';
import type * as Core from '../../src/index.js';
import type {
  FormatVectors,
  MarkedAddress,
  MistypedId,
  NamedPaymentRef,
  Refusal,
  RefusedId,
  ValidId,
} from './format-vectors.js';

/** What the checks call, of the sources or of the built package. */
type CoreModule = Pick<
  typeof Core,
  | 'IdError'
  | 'decodeId'
  | 'decodePayload'
  | 'digest'
  | 'digestHex'
  | 'encodeId'
  | 'encodePayload'
  | 'markedGroup'
  | 'parsePaymentRef'
  | 'paymentRef'
>;

export interface FormatCheck {
  readonly name: string;
  readonly run: () => void;
}

const PREFIX = 'zkpay1';
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** Every vector as a check that throws when it fails. It runs in Node and in a browser. */
export function formatChecks(core: CoreModule, vectors: FormatVectors): readonly FormatCheck[] {
  const checksOf = <T extends { readonly name: string }>(
    cases: readonly T[],
    run: (core: CoreModule, vector: T) => void,
  ): readonly FormatCheck[] =>
    cases.map((vector) => ({
      name: vector.name,
      run: () => {
        run(core, vector);
      },
    }));
  return [
    ...checksOf(vectors.valid, checkValidId),
    ...checksOf(vectors.refused, checkRefusedId),
    ...checksOf(vectors.mistyped, checkMistypedId),
    ...checksOf(vectors.paymentRefs, checkPaymentRef),
    ...checksOf(vectors.markedAddresses, checkMarkedAddress),
  ];
}

function checkValidId(core: CoreModule, vector: ValidId): void {
  const { fields, payloadHex, id, digest, paymentRef, payable } = vector;
  const payload = hexToBytes(payloadHex);
  same(bytesToHex(core.encodePayload(toFields(fields))), payloadHex);
  same(core.encodeId(payload), id);
  for (const decoded of [core.decodeId(id), core.decodeId(id.toUpperCase())]) {
    same(toHexFields(decoded.fields), fields);
    same(decoded.payable, payable);
  }
  same(core.digestHex(payload), digest);
  same(core.paymentRef(core.digest(payload)), paymentRef);
}

function checkRefusedId(core: CoreModule, { payloadHex, id, expect }: RefusedId): void {
  if (payloadHex !== undefined) {
    same(refusalOf(core, () => core.decodePayload(hexToBytes(payloadHex))), expect);
  }
  if (id !== undefined) same(refusalOf(core, () => core.decodeId(id)), expect);
}

function checkMistypedId(core: CoreModule, { id, substitutions, expect }: MistypedId): void {
  let mistyped = 0;
  for (let index = PREFIX.length; index < id.length; index += 1) {
    for (const letter of CHARSET.replace(id.charAt(index), '')) {
      const text = `${id.slice(0, index)}${letter}${id.slice(index + 1)}`;
      same(refusalOf(core, () => core.decodeId(text)), expect);
      mistyped += 1;
    }
  }
  same(mistyped, substitutions);
}

function checkPaymentRef(core: CoreModule, { digest, input, paymentRef }: NamedPaymentRef): void {
  if (digest !== undefined) same(core.paymentRef(hexToBytes(digest)), paymentRef);
  if (input !== undefined) same(core.parsePaymentRef(input), paymentRef);
}

function checkMarkedAddress(core: CoreModule, { address, groups, index }: MarkedAddress): void {
  same(core.markedGroup(address), { groups, index });
}

function toFields({ terms, ...fields }: ValidId['fields']): Core.IdFields {
  return {
    ...fields,
    networkRef: hexToBytes(fields.networkRef),
    anchor: hexToBytes(fields.anchor),
    destination: hexToBytes(fields.destination),
    nonce: hexToBytes(fields.nonce),
    terms: terms.map(({ tag, value }) => ({ tag, value: hexToBytes(value) })),
  };
}

function toHexFields(fields: Core.DecodedId['fields']): ValidId['fields'] {
  return {
    family: fields.family,
    scheme: fields.scheme,
    networkRef: bytesToHex(fields.networkRef),
    anchor: bytesToHex(fields.anchor),
    destination: bytesToHex(fields.destination),
    nonce: bytesToHex(fields.nonce),
    terms: fields.terms.map(({ tag, value }) => ({ tag, value: bytesToHex(value) })),
  };
}

function refusalOf(core: CoreModule, decode: () => unknown): Partial<Refusal> | undefined {
  try {
    decode();
    return undefined;
  } catch (error) {
    if (!(error instanceof core.IdError)) throw error;
    const { code, rule } = error;
    return { code, ...(rule === undefined ? {} : { rule }) };
  }
}

function same(actual: unknown, expected: unknown): void {
  const [got, wanted] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (got !== wanted) throw new Error(`${got} instead of ${wanted}`);
}
