import { bytesToHex } from '../../bytes.js';
import { fieldRule, nonZeroOfLength, ofLength, type FamilyRules } from './rules.js';

const INT32_BYTES = 4;

function readInt32(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(0);
}

function writeInt32(value: number): Uint8Array {
  const bytes = new Uint8Array(INT32_BYTES);
  new DataView(bytes.buffer).setInt32(0, value);
  return bytes;
}

function fromCaip2(reference: string): Uint8Array | undefined {
  const networkRef = writeInt32(Number(reference));
  return String(readInt32(networkRef)) === reference ? networkRef : undefined;
}

export const tvm: FamilyRules = {
  networkRef: fieldRule(
    'F-tvm-1',
    'ID_NETWORK',
    'tvm network ref must be a 4-byte signed int32 global ID',
    ofLength(INT32_BYTES),
  ),
  schemes: {
    1: {
      anchor: fieldRule(
        'F-tvm-2',
        'ID_ANCHOR',
        'tvm/1 anchor must be the 32-byte forwarder code cell hash',
        ofLength(32),
      ),
      destination: fieldRule(
        'F-tvm-3',
        'ID_DESTINATION',
        'tvm/1 destination must be a non-zero 32-byte account ID with no bound memo',
        nonZeroOfLength(32),
      ),
      asset: fieldRule(
        'F-tvm-4',
        'ID_TERM_VALUE',
        'tvm/1 asset term must be a non-zero 32-byte jetton master account ID',
        nonZeroOfLength(32),
      ),
    },
  },
  slip44: 607,
  toCaip2: (networkRef) => `tvm:${String(readInt32(networkRef))}`,
  fromCaip2,
  tokenToCaip19: (asset) => `jetton:0:${bytesToHex(asset)}`,
};
