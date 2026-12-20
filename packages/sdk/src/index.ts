import { eip155Adapter } from '@zkpay/family-evm';
import { FAMILY_SOLANA } from '@zkpay/family-solana';
import { FAMILY_SUI } from '@zkpay/family-sui';
import { REGISTRY_PACKAGE_NAME } from '@zkpay/registry';

export const SDK_LAUNCH_FAMILIES = [
  eip155Adapter.family,
  FAMILY_SOLANA.family,
  FAMILY_SUI.family,
] as const;

export const SDK_REGISTRY_SOURCE = REGISTRY_PACKAGE_NAME;
