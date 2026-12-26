import { bytesEqual, concatBytes } from '../bytes.js';
import { IdError } from '../errors.js';
import { familyNameByCode } from './families/codes.js';
import { familyRules } from './families/index.js';
import { enforce } from './families/rules.js';
import { encodeTerms, interpretTerms, readTerms } from './terms.js';
import type { DecodedId, IdFields } from './types.js';
import { ESCAPE, PayloadReader, uint16Bytes, withLengthPrefix } from './wire.js';

const FORMAT_VERSION = 0x02;
export const MAX_PAYLOAD_BYTES = 512;
export const NONCE_BYTES = 16;

type Interpretation = Pick<
  DecodedId,
  'familyKnown' | 'schemeKnown' | 'terms' | 'unknownTerms' | 'payable'
>;

function checkSize(payload: Uint8Array): void {
  if (payload.length <= MAX_PAYLOAD_BYTES) return;
  throw new IdError(
    'ID_TOO_LONG',
    `The payload has ${String(payload.length)} bytes, more than ${String(MAX_PAYLOAD_BYTES)}`,
    'P1',
  );
}

function checkFamily(family: number): void {
  if (Number.isInteger(family) && family > 0 && family !== ESCAPE && family <= 0xffff) return;
  throw new IdError(
    'ID_FAMILY',
    `Invalid family code: ${String(family)} (must be 0x01..0xfe or 0x0100..0xffff)`,
    'P3',
  );
}

function checkScheme(scheme: number): void {
  if (Number.isInteger(scheme) && scheme >= 0x01 && scheme <= 0xff) return;
  throw new IdError('ID_SCHEME', `Invalid scheme: ${String(scheme)} (must be 0x01..0xff)`, 'P4');
}

function checkNotEmpty(bytes: Uint8Array, field: string): void {
  if (bytes.length === 0) throw new IdError('ID_FIELD_EMPTY', `The ${field} is empty`, 'P7');
}

function checkNonce(nonce: Uint8Array): void {
  if (nonce.length === NONCE_BYTES) return;
  throw new IdError(
    'ID_TRUNCATED',
    `The nonce must have ${String(NONCE_BYTES)} bytes (got ${String(nonce.length)})`,
    'P6',
  );
}

function writePayload({ family, scheme, nonce, terms = [], ...fields }: IdFields): Uint8Array {
  return concatBytes([
    Uint8Array.of(FORMAT_VERSION),
    ...(family < ESCAPE ? [Uint8Array.of(family)] : [Uint8Array.of(ESCAPE), uint16Bytes(family)]),
    Uint8Array.of(scheme),
    withLengthPrefix(fields.networkRef),
    withLengthPrefix(fields.anchor),
    withLengthPrefix(fields.destination),
    nonce,
    encodeTerms(terms),
  ]);
}

function readFormat(reader: PayloadReader): void {
  const format = reader.readByte('format');
  if (format !== FORMAT_VERSION) {
    throw new IdError('ID_FORMAT', `Unsupported format 0x${format.toString(16)}`, 'P2');
  }
}

function readFamily(reader: PayloadReader): number {
  const code = reader.readByte('family');
  if (code !== ESCAPE) {
    checkFamily(code);
    return code;
  }
  const escaped = reader.readUint16('family');
  if (escaped <= ESCAPE) {
    throw new IdError(
      'ID_FAMILY',
      `Family code 0x${escaped.toString(16)} must not be written in the long form`,
      'P3',
    );
  }
  return escaped;
}

function readScheme(reader: PayloadReader): number {
  const scheme = reader.readByte('scheme');
  checkScheme(scheme);
  return scheme;
}

function readField(reader: PayloadReader, field: string): Uint8Array {
  const bytes = reader.readPrefixed(field);
  checkNotEmpty(bytes, field);
  return bytes;
}

function readPayload(payload: Uint8Array): Required<IdFields> {
  const reader = new PayloadReader(payload);
  readFormat(reader);
  return {
    family: readFamily(reader),
    scheme: readScheme(reader),
    networkRef: readField(reader, 'network ref'),
    anchor: readField(reader, 'anchor'),
    destination: readField(reader, 'destination'),
    nonce: reader.readBytes(NONCE_BYTES, 'nonce'),
    terms: readTerms(reader),
  };
}

function interpret(fields: IdFields): Interpretation {
  const family = familyRules(fields.family);
  const scheme = family?.schemes[fields.scheme];
  if (family !== undefined) enforce(family.networkRef, fields.networkRef);
  if (scheme !== undefined) {
    enforce(scheme.anchor, fields.anchor);
    enforce(scheme.destination, fields.destination);
  }
  return {
    familyKnown: family !== undefined,
    schemeKnown: scheme !== undefined,
    ...interpretTerms(fields.terms ?? [], scheme?.asset),
  };
}

/** Writes the bytes of a payment id. Throws `IdError` when a field breaks a rule of the spec. */
export function encodePayload(fields: IdFields): Uint8Array {
  checkFamily(fields.family);
  checkScheme(fields.scheme);
  checkNotEmpty(fields.networkRef, 'network ref');
  checkNotEmpty(fields.anchor, 'anchor');
  checkNotEmpty(fields.destination, 'destination');
  checkNonce(fields.nonce);
  const payload = writePayload(fields);
  checkSize(payload);
  interpret(fields);
  return payload;
}

/**
 * Reads the bytes of a payment id. Throws `IdError` when they break a rule of the spec, and never
 * repairs them: every payment has exactly one payload.
 */
export function decodePayload(payload: Uint8Array): DecodedId {
  checkSize(payload);
  const fields = readPayload(payload);
  const interpretation = interpret(fields);
  if (!bytesEqual(writePayload(fields), payload)) {
    throw new IdError('ID_NONCANONICAL', 'The payload is not in its canonical form', 'P13');
  }
  const familyName = familyNameByCode(fields.family);
  return {
    format: FORMAT_VERSION,
    fields,
    payload: payload.slice(),
    ...(familyName === undefined ? {} : { familyName }),
    ...interpretation,
  };
}
