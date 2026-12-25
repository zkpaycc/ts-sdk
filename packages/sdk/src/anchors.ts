import {
  UnsupportedAnchorError,
  UnsupportedSchemeError,
  type AnyFamilyAdapter,
  type VerifiedAnchor,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { hexToBytes } from '@zkpay/core/bytes';
import type { Network, SchemeDeployment, Snapshot } from '@zkpay/registry';
import { adapterOn, createChains, type Chains } from './chains.js';
import { toNetworkInput } from './networks.js';

const UPDATE_SDK = 'Update @zkpay/sdk to the latest version.';

/** A payment keeps its contract for good, also after that contract is closed for new payments. */
const CLOSED: ReadonlySet<string> = new Set(['issuance-closed', 'recovery-only']);

function findDeployment(
  { registry }: Chains,
  { caip2, family }: Network,
  scheme: number,
): SchemeDeployment | undefined {
  return registry.getSchemeDeployment(caip2, `${family}/${String(scheme)}`);
}

function toAnchor(
  adapter: AnyFamilyAdapter,
  network: Network,
  scheme: number,
  deployment: SchemeDeployment,
): VerifiedAnchor {
  return issueVerifiedAnchor({
    family: adapter.family,
    scheme,
    anchor: adapter.parseAddress(deployment.anchor),
    network: hexToBytes(network.networkRef),
    source: 'registry',
    constants: adapter.deploymentConstants(deployment),
  });
}

function findOpenNetworks({ registry, adapters }: Chains): readonly Network[] {
  return registry.listNetworks().filter((network) => {
    const schemes = adapters.getByFamily(network.family)?.schemes ?? [];
    return schemes.some(
      (scheme) => findDeployment({ registry, adapters }, network, scheme)?.status === 'active',
    );
  });
}

function notOpenError(chains: Chains, network: Network): UnsupportedAnchorError {
  const statuses = chains.registry
    .getSnapshot()
    .schemeDeployments.filter(({ caip2 }) => caip2 === network.caip2)
    .map(({ status }) => status);
  if (statuses.includes('active')) {
    return new UnsupportedAnchorError(
      `${network.name} uses a newer contract than this version of @zkpay/sdk knows. ${UPDATE_SDK}`,
      'unknown-scheme',
    );
  }
  if (statuses.some((status) => CLOSED.has(status))) {
    return new UnsupportedAnchorError(
      `The contract that this version of @zkpay/sdk knows on ${network.name} is closed for new payments. ${UPDATE_SDK}`,
      'not-deployed',
    );
  }
  const open = findOpenNetworks(chains).map(toNetworkInput).join(', ');
  return new UnsupportedAnchorError(
    `This version of @zkpay/sdk cannot create payments on ${network.name} yet. Networks that are open: ${open}`,
    'not-deployed',
  );
}

/** The contract for a new payment: the newest one that is open and that the adapter knows. */
export function anchorForNewPayment(
  chains: Chains,
  network: Network,
  adapter: AnyFamilyAdapter,
): VerifiedAnchor {
  for (const scheme of adapter.schemes.toSorted((a, b) => b - a)) {
    const deployment = findDeployment(chains, network, scheme);
    if (deployment?.status === 'active') return toAnchor(adapter, network, scheme, deployment);
  }
  throw notOpenError(chains, network);
}

/** The contract that the registry lists for a payment that exists already, open or closed. */
export function anchorOfPayment(
  chains: Chains,
  network: Network,
  adapter: AnyFamilyAdapter,
  scheme: number,
): VerifiedAnchor | undefined {
  const deployment = findDeployment(chains, network, scheme);
  if (deployment === undefined || !adapter.schemes.includes(scheme)) return undefined;
  const isUsable = deployment.status === 'active' || CLOSED.has(deployment.status);
  return isUsable ? toAnchor(adapter, network, scheme, deployment) : undefined;
}

/** The anchor of a contract that the registry lists as open for new payments. */
export function anchorFromRegistry(
  snapshot: Snapshot,
  family: string,
  scheme: number,
  caip2: string,
  adapters?: readonly AnyFamilyAdapter[],
): VerifiedAnchor {
  const chains = createChains(snapshot, adapters);
  const network = chains.registry.getNetwork(caip2);
  if (network?.family !== family) {
    throw new UnsupportedAnchorError(
      `The registry has no ${family} network "${caip2}"`,
      'network-mismatch',
    );
  }
  const adapter = adapterOn(chains, network);
  if (!adapter.schemes.includes(scheme)) throw new UnsupportedSchemeError(family, scheme);
  const deployment = findDeployment(chains, network, scheme);
  if (deployment?.status !== 'active') throw notOpenError(chains, network);
  return toAnchor(adapter, network, scheme, deployment);
}
