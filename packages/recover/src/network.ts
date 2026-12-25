import { FAMILY_CODES, fromCaip2, toCaip2, type DecodedId } from '@zkpay/core';
import { bytesToHex, toPrefixedHex } from '@zkpay/core/bytes';
import { SUI_NETWORK_REF_MAP } from '@zkpay/registry';
import { SdkConfigError } from '@zkpay/sdk';
import { resolveNetwork, type AssetNetwork } from '@zkpay/sdk/mint';
import { usageError } from './errors.js';
import { REGISTRY } from './registry.js';

/** The CAIP-2 id. One that nobody listed still gets a name, so that every command can show it. */
export function describeNetwork(family: number, ref: Uint8Array): string {
  const known = toCaip2(family, ref, SUI_NETWORK_REF_MAP);
  if (known !== undefined) return known;
  return family === FAMILY_CODES.sui ? `sui:${bytesToHex(ref)}` : toPrefixedHex(ref);
}

function toNetwork(family: number, ref: Uint8Array): AssetNetwork {
  const caip2 = describeNetwork(family, ref);
  return { caip2, name: caip2, networkRef: toPrefixedHex(ref) };
}

export function networkOfPayment({ fields }: DecodedId): AssetNetwork {
  return toNetwork(fields.family, fields.networkRef);
}

function findListedNetwork(text: string): AssetNetwork | undefined {
  try {
    const { caip2, networkRef } = resolveNetwork(REGISTRY, text);
    return { caip2, name: caip2, networkRef };
  } catch (err: unknown) {
    if (err instanceof SdkConfigError) return undefined;
    throw err;
  }
}

/** The EVM network that `--network` names, listed or not. */
export function parseEvmNetwork(text: string): AssetNetwork {
  const written = fromCaip2(text);
  const network =
    written === undefined ? findListedNetwork(text) : toNetwork(written.familyCode, written.networkRef);
  if (network?.caip2.startsWith('eip155:') !== true) {
    throw usageError('Option --network must name an EVM network, such as base or eip155:137');
  }
  return network;
}
