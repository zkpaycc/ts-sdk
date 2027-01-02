import type { AnyFamilyAdapter } from '@zkpay/core';
import { eip155Adapter } from './evm/index.js';
import { solanaAdapter } from './solana/index.js';
import { suiAdapter } from './sui/index.js';

export {
  KNOWN_ADDRESS_FAMILIES,
  formatChainAddress,
  parseChainAddress,
} from './addresses.js';
export { eip155Adapter } from './evm/index.js';
export { solanaAdapter } from './solana/index.js';
export { suiAdapter } from './sui/index.js';

export const DEFAULT_LAUNCH_ADAPTERS: readonly AnyFamilyAdapter[] = Object.freeze([
  eip155Adapter,
  solanaAdapter,
  suiAdapter,
]);

export type {
  Eip155Call,
  Eip155Reader,
  Eip155StateOverrideEntry,
  FamilyReader,
  FamilyReaderMap,
  SolanaAccountInfo,
  SolanaReader,
  SuiBalanceBreakdown,
  SuiCoinMetadata,
  SuiCoinObject,
  SuiObjectInfo,
  SuiReader,
} from './types.js';
