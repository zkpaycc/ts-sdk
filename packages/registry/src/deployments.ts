import type { SchemeDeployment } from './types.gen.js';

type WithStatus = Pick<SchemeDeployment, 'status'>;

export function isOpen({ status }: WithStatus): boolean {
  return status === 'active';
}

/** zkpay still watches its payments, also when it takes no new ones. */
export function isServed({ status }: WithStatus): boolean {
  return status === 'active' || status === 'issuance-closed';
}

/** Anyone can forward its payments, also when zkpay no longer watches them. */
export function isDeployed({ status }: WithStatus): boolean {
  return status !== 'planned';
}

/** Active anchor addresses for issuing new payments (one for EVM/Solana, all shards for Sui). */
export function activeAnchors({
  anchor,
  registries,
}: Pick<SchemeDeployment, 'anchor' | 'registries'>): readonly string[] {
  return registries !== undefined && registries.length > 0 ? registries : [anchor];
}
