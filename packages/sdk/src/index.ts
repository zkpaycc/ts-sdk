import { eip155Adapter } from '@zkpay/family-evm';
import { solanaAdapter } from '@zkpay/family-solana';
import { suiAdapter } from '@zkpay/family-sui';
import { REGISTRY_PACKAGE_NAME } from '@zkpay/registry';

export const SDK_LAUNCH_FAMILIES = [
  eip155Adapter.family,
  solanaAdapter.family,
  suiAdapter.family,
] as const;

export const SDK_REGISTRY_SOURCE = REGISTRY_PACKAGE_NAME;
