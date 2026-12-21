import { bytesToUtf8Strict, isAllZero } from '../../bytes.js';
import { IdError } from '../../errors.js';

const NATIVE_SUI_COIN_TYPE =
  '0x0000000000000000000000000000000000000000000000000000000000000002::sui::SUI';

const PRIMITIVE_TYPES = new Set([
  'bool',
  'u8',
  'u16',
  'u32',
  'u64',
  'u128',
  'u256',
  'address',
  'signer',
]);

class MoveTypeParser {
  private readonly text: string;
  private pos = 0;

  constructor(text: string) {
    this.text = text;
  }

  parseCanonicalStructTag(): boolean {
    if (!this.parseStructTag()) return false;
    return this.pos === this.text.length;
  }

  private parseStructTag(): boolean {
    // Package address: exactly "0x" + 64 lowercase hex digits.
    if (!this.consumePrefix('0x')) return false;
    for (let i = 0; i < 64; i += 1) {
      const ch = this.text[this.pos];
      if (ch === undefined || !isLowerHex(ch)) return false;
      this.pos += 1;
    }
    if (!this.consumePrefix('::')) return false;
    if (!this.parseIdentifier()) return false;
    if (!this.consumePrefix('::')) return false;
    if (!this.parseIdentifier()) return false;

    if (this.text[this.pos] === '<') {
      this.pos += 1;
      if (!this.parseTypeTag()) return false;
      while (this.text[this.pos] === ',') {
        this.pos += 1;
        if (!this.parseTypeTag()) return false;
      }
      if (this.text[this.pos] !== '>') return false;
      this.pos += 1;
    }

    return true;
  }

  private parseTypeTag(): boolean {
    if (this.text.startsWith('0x', this.pos)) {
      return this.parseStructTag();
    }
    if (this.consumePrefix('vector<')) {
      if (!this.parseTypeTag()) return false;
      if (this.text[this.pos] !== '>') return false;
      this.pos += 1;
      return true;
    }
    const start = this.pos;
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];
      if (ch !== undefined && /[a-z0-9]/.test(ch)) {
        this.pos += 1;
      } else {
        break;
      }
    }
    const word = this.text.slice(start, this.pos);
    return PRIMITIVE_TYPES.has(word);
  }

  private parseIdentifier(): boolean {
    const first = this.text[this.pos];
    if (first === undefined || !/[A-Za-z_]/.test(first)) return false;
    this.pos += 1;
    while (this.pos < this.text.length) {
      const ch = this.text[this.pos];
      if (ch !== undefined && /[A-Za-z0-9_]/.test(ch)) {
        this.pos += 1;
      } else {
        break;
      }
    }
    return true;
  }

  private consumePrefix(prefix: string): boolean {
    if (!this.text.startsWith(prefix, this.pos)) return false;
    this.pos += prefix.length;
    return true;
  }
}

function isLowerHex(ch: string): boolean {
  return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f');
}

/**
 * Validates canonical Move struct tag syntax matching `@mysten/sui` 3.2.0 `normalizeStructTag`
 * (`F-sui-4`, verified empirically in `docs/research/evidence/sui-coin-type/`).
 */
export function isCanonicalSuiStructTag(text: string): boolean {
  if (text.length === 0) return false;
  return new MoveTypeParser(text).parseCanonicalStructTag();
}

export function validateSuiNetworkRef(bytes: Uint8Array): void {
  if (bytes.length !== 4) {
    throw new IdError(
      'ID_NETWORK',
      `sui network ref must be the 4-byte chain identifier (got ${String(bytes.length)})`,
      'F-sui-1',
    );
  }
}

export function validateSuiScheme1Anchor(bytes: Uint8Array): void {
  if (bytes.length !== 32) {
    throw new IdError(
      'ID_ANCHOR',
      `sui/1 anchor must be the 32-byte Registry object ID (got ${String(bytes.length)})`,
      'F-sui-2',
    );
  }
}

export function validateSuiScheme1Destination(bytes: Uint8Array): void {
  if (bytes.length !== 32 || isAllZero(bytes)) {
    throw new IdError(
      'ID_DESTINATION',
      'sui/1 destination must be a non-zero 32-byte Sui address',
      'F-sui-3',
    );
  }
}

export function validateSuiScheme1Asset(bytes: Uint8Array): void {
  const decoded = bytesToUtf8Strict(bytes);
  if (decoded === null || decoded === NATIVE_SUI_COIN_TYPE || !isCanonicalSuiStructTag(decoded)) {
    throw new IdError(
      'ID_TERM_VALUE',
      'sui/1 asset term must be a canonical UTF-8 Move struct tag matching normalizeStructTag (and not native SUI)',
      'F-sui-4',
    );
  }
}
