import { getSchemeDeployment, isServed, type Network } from '@zkpay/registry';
import { inspectPaymentId, normalizeAddress } from '@zkpay/sdk';
import { isText } from './element.js';

export interface ChannelAddress {
  readonly paymentId: string;
  readonly networkName: string;
  readonly asset: string;
  readonly depositAddress: string;
}

function requireServed({ caip2 }: Network, scheme: string): void {
  const deployment = getSchemeDeployment(caip2, scheme);
  if (deployment === undefined || !isServed(deployment)) {
    throw new Error('zkpay does not forward payments to this address');
  }
}

export async function readChannelAddress(
  paymentId: string,
  expectedDestination?: string,
): Promise<ChannelAddress> {
  let inspected: Awaited<ReturnType<typeof inspectPaymentId>>;
  try {
    inspected = await inspectPaymentId(paymentId);
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'UnsupportedAnchorError') {
      throw new Error('This payment id does not belong to a zkpay contract', { cause: err });
    }
    throw err;
  }
  if (!inspected.payable) throw new Error('This payment id needs a newer version of zkpay');
  if (expectedDestination !== undefined) {
    if (!isText(expectedDestination)) {
      throw new Error('The wallet that has to get the money is missing');
    }
    if (normalizeAddress(inspected.network.caip2, expectedDestination.trim()) !== inspected.destination) {
      throw new Error('This payment id does not pay the expected wallet');
    }
  }
  requireServed(inspected.network, inspected.scheme);
  const asset =
    inspected.asset?.symbol ??
    (inspected.asset === undefined
      ? 'the token of this payment'
      : inspected.asset.caip19.slice(inspected.asset.caip19.indexOf('/') + 1));
  return {
    paymentId: inspected.id,
    networkName: inspected.network.name,
    asset,
    depositAddress: inspected.deposit.address,
  };
}
