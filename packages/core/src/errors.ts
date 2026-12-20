export type IdErrorCode =
  | 'ID_TOO_LONG'
  | 'ID_FORMAT'
  | 'ID_FAMILY'
  | 'ID_SCHEME'
  | 'ID_LENGTH'
  | 'ID_TRUNCATED'
  | 'ID_FIELD_EMPTY'
  | 'ID_NETWORK'
  | 'ID_ANCHOR'
  | 'ID_DESTINATION'
  | 'ID_TERM_ORDER'
  | 'ID_TERM_VALUE'
  | 'ID_NONCANONICAL'
  | 'ID_TEXT_LENGTH'
  | 'ID_TEXT_CASE'
  | 'ID_TEXT_HRP'
  | 'ID_TEXT_CHARSET'
  | 'ID_TEXT_CHECKSUM'
  | 'ID_TEXT_BECH32'
  | 'ID_TEXT_PADDING'
  | 'PARSE_INPUT_TOO_LONG';

export type AddressErrorCode = 'ADDRESS_SHAPE' | 'ADDRESS_CHECKSUM' | 'ADDRESS_ZERO';

export type AnchorFailure =
  | 'unknown-scheme'
  | 'anchor-mismatch'
  | 'network-mismatch'
  | 'code-mismatch'
  | 'upgradeable'
  | 'not-immutable'
  | 'not-deployed';

/** Base error class for every programmatic error thrown by `@zkpay/*` packages. */
export class ZkpayError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

/** Thrown when encoding, decoding, or parsing a zkpay format 0x02 payment ID fails a spec rule. */
export class IdError extends ZkpayError {
  declare readonly code: IdErrorCode;
  readonly rule?: string;

  constructor(code: IdErrorCode, message: string, rule?: string) {
    super(code, message);
    this.code = code;
    if (rule !== undefined) {
      this.rule = rule;
    }
  }
}

/** Thrown when no registered family adapter handles a decoded ID's family code or name. */
export class UnsupportedFamilyError extends ZkpayError {
  declare readonly code: 'UNSUPPORTED_FAMILY';
  readonly family: number | string;

  constructor(family: number | string, message?: string) {
    super('UNSUPPORTED_FAMILY', message ?? `Unsupported family: ${String(family)}`);
    this.code = 'UNSUPPORTED_FAMILY';
    this.family = family;
  }
}

/** Thrown when a family adapter does not support a decoded ID's contract scheme byte. */
export class UnsupportedSchemeError extends ZkpayError {
  declare readonly code: 'UNSUPPORTED_SCHEME';
  readonly family: string;
  readonly scheme: number;

  constructor(family: string, scheme: number, message?: string) {
    super('UNSUPPORTED_SCHEME', message ?? `Unsupported scheme: ${family}/${String(scheme)}`);
    this.code = 'UNSUPPORTED_SCHEME';
    this.family = family;
    this.scheme = scheme;
  }
}

/** Thrown when an anchor fails verification or does not match the ID passed to `deriveDeposit`. */
export class UnsupportedAnchorError extends ZkpayError {
  declare readonly code: 'UNSUPPORTED_ANCHOR';
  readonly reason?: AnchorFailure;

  constructor(message: string, reason?: AnchorFailure) {
    super('UNSUPPORTED_ANCHOR', message);
    this.code = 'UNSUPPORTED_ANCHOR';
    if (reason !== undefined) {
      this.reason = reason;
    }
  }
}

/** Thrown by `FamilyAdapter.parseAddress` on malformed, bad-checksum, or zero addresses. */
export class AddressError extends ZkpayError {
  declare readonly code: AddressErrorCode;

  constructor(code: AddressErrorCode, message: string) {
    super(code, message);
    this.code = code;
  }
}
