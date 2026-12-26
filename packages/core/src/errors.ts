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

/** The base of every error that a `@zkpay/*` package throws. `code` never changes for the same cause. */
export class ZkpayError extends Error {
  override readonly name: string = 'ZkpayError';
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** A text or a payload is not a valid payment id. */
export class IdError extends ZkpayError {
  override readonly name = 'IdError';
  declare readonly code: IdErrorCode;
  /** The rule of the id specification that it breaks. */
  readonly rule?: string;

  constructor(code: IdErrorCode, message: string, rule?: string) {
    super(code, message);
    if (rule !== undefined) this.rule = rule;
  }
}

/** No adapter is there for a chain family. */
export class UnsupportedFamilyError extends ZkpayError {
  override readonly name = 'UnsupportedFamilyError';
  declare readonly code: 'UNSUPPORTED_FAMILY';
  readonly family: number | string;

  constructor(family: number | string, message?: string) {
    super('UNSUPPORTED_FAMILY', message ?? `Unsupported family: ${String(family)}`);
    this.family = family;
  }
}

/** The adapter does not know this version of the zkpay contract. */
export class UnsupportedSchemeError extends ZkpayError {
  override readonly name = 'UnsupportedSchemeError';
  declare readonly code: 'UNSUPPORTED_SCHEME';
  readonly family: string;
  readonly scheme: number;

  constructor(family: string, scheme: number, message?: string) {
    super('UNSUPPORTED_SCHEME', message ?? `Unsupported scheme: ${family}/${String(scheme)}`);
    this.family = family;
    this.scheme = scheme;
  }
}

/** The contract is not the zkpay one, or it cannot be used for this payment. */
export class UnsupportedAnchorError extends ZkpayError {
  override readonly name = 'UnsupportedAnchorError';
  declare readonly code: 'UNSUPPORTED_ANCHOR';
  readonly reason?: AnchorFailure;

  constructor(message: string, reason?: AnchorFailure) {
    super('UNSUPPORTED_ANCHOR', message);
    if (reason !== undefined) this.reason = reason;
  }
}

/** An address is malformed, has a wrong checksum or is the zero address. */
export class AddressError extends ZkpayError {
  override readonly name = 'AddressError';
  declare readonly code: AddressErrorCode;

  public constructor(code: AddressErrorCode, message: string) {
    super(code, message);
  }
}
