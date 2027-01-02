import { formatEip55Address, parseEip55Address } from './evm/address.js';
import { formatSolanaAddress, parseSolanaAddress } from './solana/address.js';
import { formatSuiAddress, parseSuiAddress } from './sui/address.js';

export const KNOWN_ADDRESS_FAMILIES = Object.freeze(['eip155', 'solana', 'sui'] as const);

const PARSERS: ReadonlyMap<string, (text: string) => Uint8Array> = new Map([
  ['eip155', parseEip55Address],
  ['solana', parseSolanaAddress],
  ['sui', parseSuiAddress],
]);

const FORMATTERS: ReadonlyMap<string, (bytes: Uint8Array) => string> = new Map([
  ['eip155', formatEip55Address],
  ['solana', formatSolanaAddress],
  ['sui', formatSuiAddress],
]);

export function parseChainAddress(family: string, text: string): Uint8Array | undefined {
  return PARSERS.get(family)?.(text);
}

export function formatChainAddress(family: string, bytes: Uint8Array): string | undefined {
  return FORMATTERS.get(family)?.(bytes);
}
