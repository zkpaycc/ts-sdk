import { createAdapterSet, decodeId, toCaip19, type DecodedId } from '@zkpay/core';
import { bytesEqual } from '@zkpay/core/bytes';
import {
  SUI_NETWORK_REF_MAP,
  getAsset,
  getNetworkByRef,
  getSchemeDeployment,
  getSnapshot,
  isServed,
  type Network,
} from '@zkpay/registry';
import { eip155Adapter } from '@zkpay/sdk/evm';
import { anchorFromRegistry } from '@zkpay/sdk/mint';
import { solanaAdapter } from '@zkpay/sdk/solana';
import { suiAdapter } from '@zkpay/sdk/sui';
import { isText } from './element.js';

export interface ChannelAddress {
  readonly paymentId: string;
  readonly networkName: string;
  readonly asset: string;
  readonly depositAddress: string;
}

const adapters = createAdapterSet([eip155Adapter, solanaAdapter, suiAdapter]);

function describeAsset({ fields, terms }: DecodedId): string {
  const caip19 = toCaip19(fields.family, fields.networkRef, terms.asset, SUI_NETWORK_REF_MAP);
  if (caip19 === undefined) return 'the token of this payment';
  return getAsset(caip19)?.symbol ?? caip19.slice(caip19.indexOf('/') + 1);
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
  const decoded = decodeId(paymentId);
  const { networkRef, destination, scheme, anchor: contract } = decoded.fields;
  const adapter = adapters.forId(decoded);
  const network = getNetworkByRef(adapter.family, networkRef);
  if (network === undefined) throw new Error('zkpay does not list the network of this payment id');
  if (!decoded.payable) throw new Error('This payment id needs a newer version of zkpay');
  if (expectedDestination !== undefined) {
    if (!isText(expectedDestination)) {
      throw new Error('The wallet that has to get the money is missing');
    }
    if (!bytesEqual(adapter.parseAddress(expectedDestination.trim()), destination)) {
      throw new Error('This payment id does not pay the expected wallet');
    }
  }

  requireServed(network, `${adapter.family}/${String(scheme)}`);
  let anchor: ReturnType<typeof anchorFromRegistry>;
  try {
    anchor = anchorFromRegistry(getSnapshot(), adapter.family, scheme, network.caip2, undefined, contract);
  } catch {
    throw new Error('This payment id does not belong to a zkpay contract');
  }
  if (!bytesEqual(anchor.anchor, contract)) {
    throw new Error('This payment id does not belong to a zkpay contract');
  }
  const { address } = await adapter.deriveDeposit(decoded, anchor);
  return {
    paymentId: paymentId.toLowerCase(),
    networkName: network.name,
    asset: describeAsset(decoded),
    depositAddress: address,
  };
}
