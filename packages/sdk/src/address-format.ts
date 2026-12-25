import { formatEip55Address } from './evm/address.js';
import { formatSolanaAddress } from './solana/address.js';
import { formatSuiAddress } from './sui/address.js';

const FORMAT_ADDRESS: ReadonlyMap<string, (address: Uint8Array) => string> = new Map([
  ['eip155', formatEip55Address],
  ['solana', formatSolanaAddress],
  ['sui', formatSuiAddress],
]);

/** How the API writes an address of the family. Unlike an adapter, it cannot derive one. */
export function addressFormatOf(family: string): ((address: Uint8Array) => string) | undefined {
  return FORMAT_ADDRESS.get(family);
}
