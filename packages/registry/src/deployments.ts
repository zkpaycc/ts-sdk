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
