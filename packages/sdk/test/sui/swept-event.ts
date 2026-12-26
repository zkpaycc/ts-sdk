import { bcs } from '@mysten/sui/bcs';
import { digest } from '@zkpay/core';
import type { SuiEventRecord } from '../../src/sui/sweep.js';
import { MERCHANT, PACKAGE_ID, REGISTRY_ID, type SuiPayment } from './payment.js';

const Swept = bcs.struct('Swept', {
  registry: bcs.Address,
  deposit: bcs.Address,
  destination: bcs.Address,
  digest: bcs.byteVector(),
  coinType: bcs.string(),
  merchantAmount: bcs.u64(),
  feeAmount: bcs.u64(),
});

export interface SweptFields {
  readonly packageId?: string;
  readonly deposit?: string;
  /** Written as the chain does it: the full address without `0x`. */
  readonly coinType: string;
  readonly merchant: bigint;
  readonly fee: bigint;
}

export function makeSweptEvent(
  payment: SuiPayment,
  { packageId = PACKAGE_ID, deposit = payment.deposit.address, coinType, merchant, fee }: SweptFields,
): SuiEventRecord {
  return {
    eventType: `${packageId}::deposit::Swept`,
    bcs: Swept.serialize({
      registry: REGISTRY_ID,
      deposit,
      destination: MERCHANT,
      digest: digest(payment.id.payload),
      coinType,
      merchantAmount: merchant,
      feeAmount: fee,
    }).toBytes(),
  };
}
