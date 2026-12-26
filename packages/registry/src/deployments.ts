import type { SchemeDeployment } from './types.gen.js';

type WithStatus = Pick<SchemeDeployment, 'status'>;

/** Takes new payments. */
export function isOpen({ status }: WithStatus): boolean {
  return status === 'active';
}

/** zkpay detects and forwards payments to it, also when it takes no new ones. */
export function isServed({ status }: WithStatus): boolean {
  return status === 'active' || status === 'issuance-closed';
}

/** Has a contract, so anyone can forward the payments to it, also when zkpay no longer does. */
export function isDeployed({ status }: WithStatus): boolean {
  return status !== 'planned';
}
