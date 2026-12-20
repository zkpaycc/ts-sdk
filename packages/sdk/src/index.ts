import { eip155Adapter } from '@zkpay/family-evm';
import { FAMILY_SOLANA } from '@zkpay/family-solana';
import { suiAdapter } from '@zkpay/family-sui';
import { REGISTRY_PACKAGE_NAME } from '@zkpay/registry';

export const SDK_LAUNCH_FAMILIES = [
  eip155Adapter.family,
  FAMILY_SOLANA.family,
  suiAdapter.family,
] as const;

export const SDK_REGISTRY_SOURCE = REGISTRY_PACKAGE_NAME;
