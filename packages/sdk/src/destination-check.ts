import type { AnyFamilyAdapter, DestinationCheck, FamilyName } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import type { Network, Snapshot } from '@zkpay/registry';
import type { ByNetwork } from './by-network.js';
import { adapterOn, createChains, mergeAdapters } from './chains.js';
import { SdkConfigError } from './errors.js';
import type { Merchant } from './merchant.js';
import { resolveNetwork, type NetworkInput } from './networks.js';
import { createChainReaders, type RpcSource } from './readers.js';

export type DestinationWarningCode = 'smart_contract_network_mismatch' | 'unfunded_destination';

export interface SmartContractNetworkMismatchWarning {
  readonly code: 'smart_contract_network_mismatch';
  readonly message: string;
  readonly networks: readonly string[];
  readonly contractNetworks: readonly string[];
  readonly nonContractNetworks: readonly string[];
}

export interface UnfundedDestinationWarning {
  readonly code: 'unfunded_destination';
  readonly message: string;
  readonly networks: readonly string[];
}

export type DestinationWarning =
  | SmartContractNetworkMismatchWarning
  | UnfundedDestinationWarning;

export interface NetworkDestinationResult {
  readonly network: string;
  readonly slug: string;
  readonly check: DestinationCheck;
}

export interface ValidateDestinationResult {
  readonly family: FamilyName;
  readonly address: string;
  readonly ok: boolean;
  readonly status: 'accepted' | 'refused' | 'unchecked';
  readonly results: readonly NetworkDestinationResult[];
  readonly warnings: readonly DestinationWarning[];
}

export interface ValidateDestinationOptions {
  readonly rpcs?: ByNetwork<RpcSource> | undefined;
  readonly snapshot?: Snapshot | undefined;
  readonly adapters?: readonly AnyFamilyAdapter[] | undefined;
  readonly timeoutMs?: number | undefined;
  readonly fetch?: typeof globalThis.fetch | undefined;
}

function resolveUniqueNetworks(
  { chains }: Merchant,
  input: NetworkInput | readonly NetworkInput[],
): readonly Network[] {
  const list = typeof input === 'string' ? [input] : input;
  if (list.length === 0) {
    throw new SdkConfigError('validateDestination requires at least one network');
  }
  const seen = new Set<string>();
  const resolved: Network[] = [];
  for (const item of list) {
    const network = resolveNetwork(chains.registry, item);
    if (seen.has(network.caip2)) continue;
    seen.add(network.caip2);
    resolved.push(network);
  }
  const [first] = resolved;
  if (first !== undefined && resolved.some((n) => n.family !== first.family)) {
    throw new SdkConfigError('validateDestination requires all networks to belong to the same family');
  }
  return resolved;
}

function buildWarnings(results: readonly NetworkDestinationResult[]): DestinationWarning[] {
  const warnings: DestinationWarning[] = [];
  if (results.length > 1) {
    const contracts = results
      .filter((r) => r.check.status !== 'unchecked' && r.check.accountKind === 'contract')
      .map((r) => r.network);
    const nonContracts = results
      .filter(
        (r) =>
          r.check.status !== 'unchecked' &&
          (r.check.accountKind === 'eoa' || r.check.accountKind === 'delegated'),
      )
      .map((r) => r.network);
    if (contracts.length > 0 && nonContracts.length > 0) {
      warnings.push({
        code: 'smart_contract_network_mismatch',
        message: `Destination is a smart contract on ${contracts.join(', ')} but not on ${nonContracts.join(', ')}. Make sure you control it on every selected network.`,
        networks: [...contracts, ...nonContracts],
        contractNetworks: contracts,
        nonContractNetworks: nonContracts,
      });
    }
  }
  const unfunded = results
    .filter((r) => r.check.status === 'accepted' && r.check.funded === false)
    .map((r) => r.network);
  if (unfunded.length > 0) {
    warnings.push({
      code: 'unfunded_destination',
      message: `Destination has no balance yet on ${unfunded.join(', ')}. Small first payments may be deferred until it meets account minimums.`,
      networks: unfunded,
    });
  }
  return warnings;
}

export async function validateDestinationOn(
  merchant: Merchant,
  networksInput: NetworkInput | readonly NetworkInput[],
  address: string,
): Promise<ValidateDestinationResult> {
  if (typeof address !== 'string' || address.trim() === '') {
    throw new SdkConfigError('validateDestination requires a non-empty address');
  }
  const networks = resolveUniqueNetworks(merchant, networksInput);
  const firstNetwork = networks[0];
  if (firstNetwork === undefined) {
    throw new SdkConfigError('validateDestination requires at least one network');
  }
  const adapter = adapterOn(merchant.chains, firstNetwork);
  const firstRef = hexToBytes(firstNetwork.networkRef);
  const destination = adapter.parseAddress(address, firstRef);
  const formatted = adapter.formatAddress(destination, firstRef);

  const results = await Promise.all(
    networks.map(async (network): Promise<NetworkDestinationResult> => {
      const reader = merchant.readers.readerOn(network, adapter);
      const check: DestinationCheck =
        reader === undefined
          ? { status: 'unchecked', reason: 'reader-failed' }
          : await adapter.checkDestination(destination, hexToBytes(network.networkRef), reader);
      return { network: network.caip2, slug: network.slug, check };
    }),
  );

  const hasRefused = results.some((r) => r.check.status === 'refused');
  const hasUnchecked = results.some((r) => r.check.status === 'unchecked');
  const status = hasRefused ? 'refused' : hasUnchecked ? 'unchecked' : 'accepted';
  return {
    family: adapter.family,
    address: formatted,
    ok: !hasRefused,
    status,
    results,
    warnings: buildWarnings(results),
  };
}

export async function validateDestination(
  networks: NetworkInput | readonly NetworkInput[],
  address: string,
  options: ValidateDestinationOptions = {},
): Promise<ValidateDestinationResult> {
  const chains = createChains(options.snapshot, mergeAdapters(options.adapters));
  const readers = createChainReaders(options.rpcs, chains.registry, {
    timeoutMs: options.timeoutMs,
    fetch: options.fetch,
  });
  return validateDestinationOn(
    { chains, anchorOverrides: new Map(), readers },
    networks,
    address,
  );
}
