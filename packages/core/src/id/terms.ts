import { concatBytes, decodeMinimalUint, isValidMinimalNonZeroUint } from '../bytes.js';
import { IdError } from '../errors.js';
import { enforce, type FieldRule } from './families/rules.js';
import {
  CORE_TERM_TAGS,
  type DecodedId,
  type DecodedTerms,
  type Term,
  type UnknownTerm,
} from './types.js';
import { withLengthPrefix, type PayloadReader } from './wire.js';

const FIRST_MUST_UNDERSTAND_TAG = 0x80;
const CORE_TAGS: ReadonlySet<number> = new Set(Object.values(CORE_TERM_TAGS));

function checkTagOrder(tag: number, previous: number): void {
  if (Number.isInteger(tag) && tag > previous && tag <= 0xff) return;
  throw new IdError(
    'ID_TERM_ORDER',
    `Term tags must be 0x01..0xff in strictly ascending order (0x${tag.toString(16)} follows 0x${previous.toString(16)})`,
    'P11',
  );
}

/** The terms as they stand at the end of a payload. Throws `IdError` when their tags do not ascend. */
export function encodeTerms(terms: readonly Term[]): Uint8Array {
  return concatBytes(
    terms.flatMap(({ tag, value }, index) => {
      checkTagOrder(tag, terms[index - 1]?.tag ?? 0);
      return [Uint8Array.of(tag), withLengthPrefix(value)];
    }),
  );
}

export function readTerms(reader: PayloadReader): readonly Term[] {
  const terms: Term[] = [];
  let previous = 0;
  while (!reader.atEnd) {
    const tag = reader.readByte('tag of a term');
    checkTagOrder(tag, previous);
    terms.push({ tag, value: reader.readPrefixed(`term 0x${tag.toString(16)}`) });
    previous = tag;
  }
  return terms;
}

function readUint(value: Uint8Array | undefined, name: string, maxBytes: number): bigint | undefined {
  if (value === undefined) return undefined;
  if (!isValidMinimalNonZeroUint(value, 1, maxBytes)) {
    throw new IdError(
      'ID_TERM_VALUE',
      `The ${name} must be a minimal non-zero big-endian uint of 1..${String(maxBytes)} bytes`,
      'P12',
    );
  }
  return decodeMinimalUint(value);
}

function checkAsset(asset: Uint8Array, rule: FieldRule | undefined): void {
  if (asset.length === 0) {
    throw new IdError('ID_TERM_VALUE', 'The asset must not be empty', 'P12');
  }
  if (rule !== undefined) enforce(rule, asset);
}

function readCoreTerms(terms: readonly Term[], assetRule: FieldRule | undefined): DecodedTerms {
  const valueOf = (wanted: number): Uint8Array | undefined =>
    terms.find(({ tag }) => tag === wanted)?.value;

  const asset = valueOf(CORE_TERM_TAGS.asset);
  if (asset !== undefined) checkAsset(asset, assetRule);
  const amount = readUint(valueOf(CORE_TERM_TAGS.amount), 'amount', 32);
  const quoteExpiry = readUint(valueOf(CORE_TERM_TAGS.quoteExpiry), 'quote expiry', 8);
  return {
    ...(asset === undefined ? {} : { asset }),
    ...(amount === undefined ? {} : { amount }),
    ...(quoteExpiry === undefined ? {} : { quoteExpiry }),
  };
}

/** `assetRule` is `undefined` for a scheme this version does not know. */
export function interpretTerms(
  terms: readonly Term[],
  assetRule: FieldRule | undefined,
): Pick<DecodedId, 'terms' | 'unknownTerms' | 'payable'> {
  const unknownTerms: readonly UnknownTerm[] = terms
    .filter(({ tag }) => !CORE_TAGS.has(tag))
    .map((term) => ({ ...term, mustUnderstand: term.tag >= FIRST_MUST_UNDERSTAND_TAG }));
  return {
    terms: readCoreTerms(terms, assetRule),
    unknownTerms,
    payable: !unknownTerms.some(({ mustUnderstand }) => mustUnderstand),
  };
}
