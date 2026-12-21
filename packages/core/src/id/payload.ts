import {
  bytesEqual,
  decodeMinimalUint,
  isValidMinimalNonZeroUint,
} from '../bytes.js';
import { IdError } from '../errors.js';
import { FAMILY_VALIDATORS } from './families/index.js';
import {
  CORE_TERM_TAGS,
  familyNameByCode,
  type DecodedId,
  type DecodedTerms,
  type IdFields,
  type Term,
  type UnknownTerm,
} from './types.js';

export const FORMAT_VERSION_V2 = 0x02 as const;
export const MAX_PAYLOAD_BYTES = 512;
export const NONCE_BYTES = 16;

function encodeLengthPrefix(length: number, out: number[]): void {
  if (!Number.isInteger(length) || length < 0 || length > 0xffff) {
    throw new IdError('ID_LENGTH', `Invalid field length: ${String(length)}`, 'P5');
  }
  if (length < 255) {
    out.push(length);
  } else {
    out.push(0xff, (length >> 8) & 0xff, length & 0xff);
  }
}

function readLengthPrefix(bytes: Uint8Array, offset: number): { length: number; nextOffset: number } {
  if (offset >= bytes.length) {
    throw new IdError('ID_TRUNCATED', 'Unexpected end of payload reading length prefix', 'P6');
  }
  const first = bytes[offset];
  if (first === undefined) {
    throw new IdError('ID_TRUNCATED', 'Unexpected end of payload reading length prefix', 'P6');
  }
  if (first < 0xff) {
    return { length: first, nextOffset: offset + 1 };
  }
  if (offset + 3 > bytes.length) {
    throw new IdError('ID_TRUNCATED', 'Unexpected end of payload reading 2-byte escaped length', 'P6');
  }
  const hi = bytes[offset + 1] ?? 0;
  const lo = bytes[offset + 2] ?? 0;
  const length = (hi << 8) | lo;
  if (length < 255) {
    throw new IdError(
      'ID_LENGTH',
      `Long length form (0xff + u16) used for length ${String(length)} < 255`,
      'P5',
    );
  }
  return { length, nextOffset: offset + 3 };
}

function readLengthPrefixedSlice(
  bytes: Uint8Array,
  offset: number,
  fieldLabel: string,
): { slice: Uint8Array; nextOffset: number } {
  const { length, nextOffset } = readLengthPrefix(bytes, offset);
  if (nextOffset + length > bytes.length) {
    throw new IdError(
      'ID_TRUNCATED',
      `Field "${fieldLabel}" length ${String(length)} exceeds remaining payload bytes`,
      'P6',
    );
  }
  return {
    slice: bytes.slice(nextOffset, nextOffset + length),
    nextOffset: nextOffset + length,
  };
}

function validateAndParseTerms(
  terms: readonly Term[],
  family: number,
  scheme: number,
): {
  decodedTerms: DecodedTerms;
  unknownTerms: UnknownTerm[];
  payable: boolean;
} {
  const familyValidator = FAMILY_VALIDATORS[family];
  const schemeValidator = familyValidator?.schemes[scheme];

  let prevTag = 0;
  let asset: Uint8Array | undefined;
  let amount: bigint | undefined;
  let quoteExpiry: bigint | undefined;
  const unknownTerms: UnknownTerm[] = [];
  let payable = true;

  for (const term of terms) {
    if (!Number.isInteger(term.tag) || term.tag < 0x01 || term.tag > 0xff || term.tag <= prevTag) {
      throw new IdError(
        'ID_TERM_ORDER',
        `Term tags must be 0x01..0xff in strictly ascending order (saw 0x${term.tag.toString(16)})`,
        'P11',
      );
    }
    prevTag = term.tag;

    if (term.tag === CORE_TERM_TAGS.asset) {
      if (term.value.length === 0) {
        throw new IdError('ID_TERM_VALUE', 'Asset term (0x01) must not be empty', 'P12');
      }
      if (schemeValidator !== undefined) {
        schemeValidator.validateAsset(term.value);
      }
      asset = term.value;
    } else if (term.tag === CORE_TERM_TAGS.amount) {
      if (!isValidMinimalNonZeroUint(term.value, 1, 32)) {
        throw new IdError(
          'ID_TERM_VALUE',
          'Amount term (0x02) must be a minimal non-zero big-endian uint of 1..32 bytes',
          'P12',
        );
      }
      amount = decodeMinimalUint(term.value);
    } else if (term.tag === CORE_TERM_TAGS.quoteExpiry) {
      if (!isValidMinimalNonZeroUint(term.value, 1, 8)) {
        throw new IdError(
          'ID_TERM_VALUE',
          'quote_expiry term (0x03) must be a minimal non-zero big-endian uint of 1..8 bytes',
          'P12',
        );
      }
      quoteExpiry = decodeMinimalUint(term.value);
    } else {
      const mustUnderstand = term.tag >= 0x80;
      if (mustUnderstand) {
        payable = false;
      }
      unknownTerms.push({
        tag: term.tag,
        value: term.value,
        mustUnderstand,
      });
    }
  }

  const decodedTerms: DecodedTerms = {
    ...(asset !== undefined ? { asset } : {}),
    ...(amount !== undefined ? { amount } : {}),
    ...(quoteExpiry !== undefined ? { quoteExpiry } : {}),
  };

  return { decodedTerms, unknownTerms, payable };
}

function validateFields(fields: IdFields): {
  familyKnown: boolean;
  schemeKnown: boolean;
  decodedTerms: DecodedTerms;
  unknownTerms: UnknownTerm[];
  payable: boolean;
} {
  if (
    !Number.isInteger(fields.family) ||
    fields.family <= 0 ||
    fields.family === 0xff ||
    fields.family > 0xffff
  ) {
    throw new IdError(
      'ID_FAMILY',
      `Invalid family code: ${String(fields.family)} (must be 0x01..0xfe or 0x0100..0xffff)`,
      'P3',
    );
  }
  if (!Number.isInteger(fields.scheme) || fields.scheme < 0x01 || fields.scheme > 0xff) {
    throw new IdError(
      'ID_SCHEME',
      `Invalid scheme byte: ${String(fields.scheme)} (must be 0x01..0xff)`,
      'P4',
    );
  }
  if (fields.networkRef.length === 0) {
    throw new IdError('ID_FIELD_EMPTY', 'networkRef must not be empty', 'P7');
  }
  if (fields.anchor.length === 0) {
    throw new IdError('ID_FIELD_EMPTY', 'anchor must not be empty', 'P7');
  }
  if (fields.destination.length === 0) {
    throw new IdError('ID_FIELD_EMPTY', 'destination must not be empty', 'P7');
  }
  if (fields.nonce.length !== NONCE_BYTES) {
    throw new IdError(
      'ID_TRUNCATED',
      `nonce must be exactly ${String(NONCE_BYTES)} bytes (got ${String(fields.nonce.length)})`,
      'P6',
    );
  }

  const familyValidator = FAMILY_VALIDATORS[fields.family];
  const familyKnown = familyValidator !== undefined;
  let schemeKnown = false;

  if (familyValidator !== undefined) {
    familyValidator.validateNetworkRef(fields.networkRef);
    const schemeValidator = familyValidator.schemes[fields.scheme];
    if (schemeValidator !== undefined) {
      schemeKnown = true;
      schemeValidator.validateAnchor(fields.anchor);
      schemeValidator.validateDestination(fields.destination);
    }
  }

  const { decodedTerms, unknownTerms, payable } = validateAndParseTerms(
    fields.terms ?? [],
    fields.family,
    fields.scheme,
  );

  return { familyKnown, schemeKnown, decodedTerms, unknownTerms, payable };
}

/**
 * Encodes a sorted list of format `0x02` TLV terms into canonical bytes (`SPEC.md` §1.7).
 * Enforces strictly ascending non-zero tags (`P11`) and minimal length prefixes (`P5`).
 */
export function encodeTerms(terms: readonly Term[]): Uint8Array {
  const out: number[] = [];
  let prevTag = 0;
  for (const term of terms) {
    if (!Number.isInteger(term.tag) || term.tag < 0x01 || term.tag > 0xff || term.tag <= prevTag) {
      throw new IdError(
        'ID_TERM_ORDER',
        `Term tags must be 0x01..0xff in strictly ascending order (saw 0x${term.tag.toString(16)})`,
        'P11',
      );
    }
    prevTag = term.tag;
    out.push(term.tag);
    encodeLengthPrefix(term.value.length, out);
    for (const b of term.value) out.push(b);
  }
  return Uint8Array.from(out);
}

/**
 * Encodes format `0x02` payment ID fields into canonical binary payload bytes.
 * Enforces all `P1`..`P12` and `F-<family>-1..4` rules before returning.
 */
export function encodePayload(fields: IdFields): Uint8Array {
  validateFields(fields);

  const out: number[] = [FORMAT_VERSION_V2];

  if (fields.family <= 0xfe) {
    out.push(fields.family);
  } else {
    out.push(0xff, (fields.family >> 8) & 0xff, fields.family & 0xff);
  }

  out.push(fields.scheme);

  encodeLengthPrefix(fields.networkRef.length, out);
  for (const b of fields.networkRef) out.push(b);

  encodeLengthPrefix(fields.anchor.length, out);
  for (const b of fields.anchor) out.push(b);

  encodeLengthPrefix(fields.destination.length, out);
  for (const b of fields.destination) out.push(b);

  for (const b of fields.nonce) out.push(b);

  for (const b of encodeTerms(fields.terms ?? [])) out.push(b);

  if (out.length > MAX_PAYLOAD_BYTES) {
    throw new IdError(
      'ID_TOO_LONG',
      `Encoded payload length ${String(out.length)} exceeds ${String(MAX_PAYLOAD_BYTES)}-byte cap`,
      'P1',
    );
  }

  return Uint8Array.from(out);
}

/**
 * Strictly decodes and validates a format `0x02` binary payload (`P1`..`P13`, `F-<family>-1..4`).
 * Never silently normalizes input; verifies canonical round-trip re-encoding (`P13`).
 */
export function decodePayload(bytes: Uint8Array): DecodedId {
  // P1: max 512 bytes.
  if (bytes.length > MAX_PAYLOAD_BYTES) {
    throw new IdError(
      'ID_TOO_LONG',
      `Payload length ${String(bytes.length)} exceeds ${String(MAX_PAYLOAD_BYTES)}-byte cap`,
      'P1',
    );
  }

  // P6 / P2: format byte 0 MUST be 0x02.
  if (bytes.length === 0) {
    throw new IdError('ID_TRUNCATED', 'Empty payload', 'P6');
  }
  if (bytes[0] !== FORMAT_VERSION_V2) {
    throw new IdError(
      'ID_FORMAT',
      `Unsupported payload format byte 0x${(bytes[0] ?? 0).toString(16).padStart(2, '0')} (expected 0x02)`,
      'P2',
    );
  }

  // P3: family code (0x01..0xfe, or 0xff + u16 BE >= 0x0100).
  let offset = 1;
  if (offset >= bytes.length) {
    throw new IdError('ID_TRUNCATED', 'Truncated payload before family byte', 'P6');
  }
  const familyByte = bytes[offset] ?? 0;
  offset += 1;

  let family: number;
  if (familyByte === 0x00) {
    throw new IdError('ID_FAMILY', 'Family code 0x00 is reserved and invalid', 'P3');
  } else if (familyByte === 0xff) {
    if (offset + 2 > bytes.length) {
      throw new IdError('ID_TRUNCATED', 'Truncated payload inside escaped family code', 'P6');
    }
    const hi = bytes[offset] ?? 0;
    const lo = bytes[offset + 1] ?? 0;
    offset += 2;
    family = (hi << 8) | lo;
    if (family < 0x0100) {
      throw new IdError(
        'ID_FAMILY',
        `Escaped family code 0x${family.toString(16).padStart(4, '0')} must be >= 0x0100`,
        'P3',
      );
    }
  } else {
    family = familyByte;
  }

  // P4: scheme byte (0x01..0xff).
  if (offset >= bytes.length) {
    throw new IdError('ID_TRUNCATED', 'Truncated payload before scheme byte', 'P6');
  }
  const scheme = bytes[offset] ?? 0;
  offset += 1;
  if (scheme === 0x00) {
    throw new IdError('ID_SCHEME', 'Scheme byte 0x00 is invalid in format 0x02', 'P4');
  }

  // Variable length-prefixed fields: networkRef, anchor, destination (P5, P6, P7).
  const netRead = readLengthPrefixedSlice(bytes, offset, 'networkRef');
  offset = netRead.nextOffset;
  if (netRead.slice.length === 0) {
    throw new IdError('ID_FIELD_EMPTY', 'networkRef must not be empty', 'P7');
  }

  const anchorRead = readLengthPrefixedSlice(bytes, offset, 'anchor');
  offset = anchorRead.nextOffset;
  if (anchorRead.slice.length === 0) {
    throw new IdError('ID_FIELD_EMPTY', 'anchor must not be empty', 'P7');
  }

  const destRead = readLengthPrefixedSlice(bytes, offset, 'destination');
  offset = destRead.nextOffset;
  if (destRead.slice.length === 0) {
    throw new IdError('ID_FIELD_EMPTY', 'destination must not be empty', 'P7');
  }

  // Fixed 16-byte nonce (P6).
  if (offset + NONCE_BYTES > bytes.length) {
    throw new IdError('ID_TRUNCATED', 'Truncated payload inside 16-byte nonce', 'P6');
  }
  const nonce = bytes.slice(offset, offset + NONCE_BYTES);
  offset += NONCE_BYTES;

  // TLV terms to exact EOF (P5, P6, P11).
  const terms: Term[] = [];
  let prevTag = 0;
  while (offset < bytes.length) {
    const tag = bytes[offset] ?? 0;
    offset += 1;
    if (tag === 0x00 || tag <= prevTag) {
      throw new IdError(
        'ID_TERM_ORDER',
        `Term tag 0x${tag.toString(16).padStart(2, '0')} violates strictly ascending non-zero order`,
        'P11',
      );
    }
    prevTag = tag;
    const valRead = readLengthPrefixedSlice(bytes, offset, `term 0x${tag.toString(16)}`);
    offset = valRead.nextOffset;
    terms.push({ tag, value: valRead.slice });
  }

  const fields = {
    family,
    scheme,
    networkRef: netRead.slice,
    anchor: anchorRead.slice,
    destination: destRead.slice,
    nonce,
    terms,
  };

  // Validate P8..P12 and F-<family>-1..4.
  const { familyKnown, schemeKnown, decodedTerms, unknownTerms, payable } = validateFields(fields);

  // P13: canonical round-trip check.
  const reencoded = encodePayload(fields);
  if (!bytesEqual(reencoded, bytes)) {
    throw new IdError('ID_NONCANONICAL', 'Re-encoded payload does not match input bytes', 'P13');
  }

  const familyName = familyNameByCode(family);
  const payloadCopy = bytes.slice();

  return {
    format: FORMAT_VERSION_V2,
    fields,
    payload: payloadCopy,
    ...(familyName !== undefined ? { familyName } : {}),
    familyKnown,
    schemeKnown,
    terms: decodedTerms,
    unknownTerms,
    payable,
  };
}
