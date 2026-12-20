import { FAMILY_EVM } from '@zkpay/family-evm';
import { FAMILY_SOLANA } from '@zkpay/family-solana';
import { FAMILY_SUI } from '@zkpay/family-sui';
import { REGISTRY_PACKAGE_NAME } from '@zkpay/registry';

export const SDK_LAUNCH_FAMILIES = [
  FAMILY_EVM.family,
  FAMILY_SOLANA.family,
  FAMILY_SUI.family,
] as const;

export const SDK_REGISTRY_SOURCE = REGISTRY_PACKAGE_NAME;
