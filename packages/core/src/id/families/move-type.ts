const ADDRESS = /0x[0-9a-f]{64}/y;
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/y;
const PRIMITIVE = /(?:bool|u8|u16|u32|u64|u128|u256|address|signer)(?![a-z0-9])/y;

class MoveTypeReader {
  readonly #text: string;
  #position = 0;

  constructor(text: string) {
    this.#text = text;
  }

  get atEnd(): boolean {
    return this.#position === this.#text.length;
  }

  readStruct(): boolean {
    return (
      this.#skip(ADDRESS) &&
      this.#skipText('::') &&
      this.#skip(IDENTIFIER) &&
      this.#skipText('::') &&
      this.#skip(IDENTIFIER) &&
      (!this.#skipText('<') || this.#readParameters())
    );
  }

  #readParameters(): boolean {
    do {
      if (!this.#readType()) return false;
    } while (this.#skipText(','));
    return this.#skipText('>');
  }

  #readType(): boolean {
    if (this.#skipText('vector<')) return this.#readType() && this.#skipText('>');
    return this.#skip(PRIMITIVE) || this.readStruct();
  }

  #skipText(expected: string): boolean {
    if (!this.#text.startsWith(expected, this.#position)) return false;
    this.#position += expected.length;
    return true;
  }

  #skip(pattern: RegExp): boolean {
    pattern.lastIndex = this.#position;
    if (!pattern.test(this.#text)) return false;
    this.#position = pattern.lastIndex;
    return true;
  }
}

/** Whether `normalizeStructTag` of `@mysten/sui` 3.2.0 would give back the same text. */
export function isCanonicalSuiStructTag(text: string): boolean {
  const reader = new MoveTypeReader(text);
  return reader.readStruct() && reader.atEnd;
}
