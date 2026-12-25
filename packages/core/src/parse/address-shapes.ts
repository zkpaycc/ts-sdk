import type { KnownFamilyName } from '../id/families/codes.js';
import { isValidNearAccountId } from '../id/families/near.js';

/** Whether a text looks like an address of the family. Its checksum is not verified. */
type AddressShape = (text: string) => boolean;

export const isEvmAddress: AddressShape = (text) => /^0x[0-9a-fA-F]{40}$/.test(text);
export const isTronAddress: AddressShape = (text) => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(text);
export const isSuiAddress: AddressShape = (text) => /^0x[0-9a-fA-F]{64}$/.test(text);
export const isSolanaAddress: AddressShape = (text) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text);
export const isTonFriendlyAddress: AddressShape = (text) =>
  /^(?:EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/.test(text);

const isTonRawAddress: AddressShape = (text) => /^-?[0-9]+:[0-9a-fA-F]{64}$/.test(text);

/** A NEAR account without a dot could be any word, so only the generated ones count. */
const isNearAddress: AddressShape = (text) =>
  /^(?:0x[0-9a-f]{40}|0u[0-9a-f]{40}|[0-9a-f]{64})$/.test(text) ||
  (text.includes('.') && isValidNearAccountId(text));

const ADDRESS_SHAPES: Readonly<Record<KnownFamilyName, AddressShape>> = {
  eip155: isEvmAddress,
  tron: isTronAddress,
  sui: isSuiAddress,
  tvm: (text) => isTonFriendlyAddress(text) || isTonRawAddress(text),
  near: isNearAddress,
  solana: (text) => isSolanaAddress(text) && !isTronAddress(text),
};

export function familiesOfAddress(text: string): readonly string[] {
  return Object.entries(ADDRESS_SHAPES)
    .filter(([, matches]) => matches(text))
    .map(([family]) => family);
}
