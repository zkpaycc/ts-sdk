import { formatEip55Address, parseEip55Address } from './evm/address.js';
import { formatSolanaAddress, parseSolanaAddress } from './solana/address.js';
import { formatSuiAddress, parseSuiAddress } from './sui/address.js';

const FORMAT_ADDRESS: ReadonlyMap<string, (address: Uint8Array) => string> = new Map([
  ['eip155', formatEip55Address],
  ['solana', formatSolanaAddress],
  ['sui', formatSuiAddress],
]);

export const ADDRESS_PARSERS: ReadonlyMap<string, (text: string) => Uint8Array> = new Map([
  ['eip155', parseEip55Address],
  ['solana', parseSolanaAddress],
  ['sui', parseSuiAddress],
]);

export function addressFormatOf(family: string): ((address: Uint8Array) => string) | undefined {
  return FORMAT_ADDRESS.get(family);
}

export function addressParseOf(family: string): ((text: string) => Uint8Array) | undefined {
  return ADDRESS_PARSERS.get(family);
}
