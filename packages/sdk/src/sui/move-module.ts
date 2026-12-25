import { bytesEqual, hexToBytes, isAllZero } from '@zkpay/core/bytes';
import { SUI_ADDRESS_LENGTH } from './address.js';

const MAGIC = hexToBytes('a11ceb0b');
/** The magic bytes and the version. */
const HEADER_LENGTH = 8;
const MODULE_HANDLES = 0x01;
const ADDRESS_IDENTIFIERS = 0x08;
const MAX_SHIFT = 28;

interface Table {
  readonly start: number;
  readonly end: number;
}

function invalidModule(): RangeError {
  return new RangeError('Not a compiled Move module that still waits for its address');
}

function createCursor(module: Uint8Array, start: number) {
  let position = start;

  function readByte(): number {
    const byte = module[position];
    if (byte === undefined) throw invalidModule();
    position += 1;
    return byte;
  }

  function readUleb128(): number {
    let value = 0;
    for (let shift = 0; shift <= MAX_SHIFT; shift += 7) {
      const byte = readByte();
      value |= (byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
    throw invalidModule();
  }

  return { readByte, readUleb128, position: () => position };
}

function readTables(module: Uint8Array): ReadonlyMap<number, Table> {
  const cursor = createCursor(module, HEADER_LENGTH);
  const headers = Array.from({ length: cursor.readUleb128() }, () => ({
    kind: cursor.readByte(),
    offset: cursor.readUleb128(),
    length: cursor.readUleb128(),
  }));
  const base = cursor.position();
  return new Map(
    headers.map(({ kind, offset, length }) => [
      kind,
      { start: base + offset, end: base + offset + length },
    ]),
  );
}

function requireTable(tables: ReadonlyMap<number, Table>, kind: number): Table {
  const table = tables.get(kind);
  if (table === undefined) throw invalidModule();
  return table;
}

/** The module names itself by a handle, and the handle names its address and its name by index. */
function findOwnAddress(module: Uint8Array): number {
  const tables = readTables(module);
  const endOfTables = Math.max(...[...tables.values()].map(({ end }) => end));
  const ownHandle = createCursor(module, endOfTables).readUleb128();

  const handles = createCursor(module, requireTable(tables, MODULE_HANDLES).start);
  for (let index = 0; index < ownHandle; index += 1) {
    handles.readUleb128();
    handles.readUleb128();
  }
  const { start } = requireTable(tables, ADDRESS_IDENTIFIERS);
  return start + handles.readUleb128() * SUI_ADDRESS_LENGTH;
}

/**
 * Gives a compiled module the address that publishing gave its package, and changes nothing else.
 * Other zeros in the module stay, like the `@0x0` that the contract compares with.
 */
export function patchMoveModuleSelfAddress(
  compiledModule: Uint8Array,
  packageId: Uint8Array,
): Uint8Array {
  if (packageId.length !== SUI_ADDRESS_LENGTH) {
    throw new RangeError('A Sui package id has 32 bytes');
  }
  if (!bytesEqual(compiledModule.subarray(0, MAGIC.length), MAGIC)) throw invalidModule();
  const start = findOwnAddress(compiledModule);
  const placeholder = compiledModule.subarray(start, start + SUI_ADDRESS_LENGTH);
  if (placeholder.length !== SUI_ADDRESS_LENGTH || !isAllZero(placeholder)) throw invalidModule();

  const published = compiledModule.slice();
  published.set(packageId, start);
  return published;
}
