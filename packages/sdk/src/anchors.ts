import {
  UnsupportedAnchorError,
  UnsupportedSchemeError,
  type AnyFamilyAdapter,
  type VerifiedAnchor,
} from '@zkpay/core';
import { issueVerifiedAnchor } from '@zkpay/core/adapter-internal';
import { bytesEqual, hexToBytes } from '@zkpay/core/bytes';
import {
  activeAnchors,
  isDeployed,
  isOpen,
  type Network,
  type SchemeDeployment,
  type Snapshot,
} from '@zkpay/registry';
import { adapterOn, createChains, type Chains } from './chains.js';
import { findSuiRegistryIndex } from './sui/deposit.js';

const UPDATE_SDK = 'Update @zkpay/sdk to the latest version.';

function randomIndex(length: number): number {
  if (length <= 1) return 0;
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return (buf[0] ?? 0) % length;
}

function findDeployment(
  { registry }: Chains,
  { caip2, family }: Network,
  scheme: number,
): SchemeDeployment | undefined {
  return registry.getSchemeDeployment(caip2, `${family}/${String(scheme)}`);
}

function findOpenDeployment(
  chains: Chains,
  network: Network,
  scheme: number,
): SchemeDeployment | undefined {
  const deployment = findDeployment(chains, network, scheme);
  return deployment !== undefined && isOpen(deployment) ? deployment : undefined;
}

function toAnchor(
  adapter: AnyFamilyAdapter,
  network: Network,
  scheme: number,
  deployment: SchemeDeployment,
  chosenAnchor: string = deployment.anchor,
): VerifiedAnchor {
  return issueVerifiedAnchor({
    family: adapter.family,
    scheme,
    anchor: adapter.parseAddress(chosenAnchor),
    network: hexToBytes(network.networkRef),
    source: 'registry',
    constants: adapter.deploymentConstants({ ...deployment, anchor: chosenAnchor }),
  });
}

function matchesDeploymentAnchor(
  adapter: AnyFamilyAdapter,
  network: Network,
  deployment: SchemeDeployment,
  candidate: Uint8Array,
): string | undefined {
  const listed = activeAnchors(deployment);
  const exact = listed.find((address) => bytesEqual(adapter.parseAddress(address), candidate));
  if (exact !== undefined) return exact;
  if (deployment.rootId !== undefined) {
    const index = findSuiRegistryIndex(adapter.parseAddress(deployment.rootId), candidate);
    if (index !== undefined) return adapter.formatAddress(candidate, hexToBytes(network.networkRef));
  }
  return undefined;
}

function findOpenNetworks(chains: Chains): readonly Network[] {
  return chains.registry.listNetworks().filter((network) => {
    const schemes = chains.adapters.getByFamily(network.family)?.schemes ?? [];
    return schemes.some((scheme) => findOpenDeployment(chains, network, scheme) !== undefined);
  });
}

function notOpenError(chains: Chains, network: Network): UnsupportedAnchorError {
  const deployments = chains.registry
    .getSnapshot()
    .schemeDeployments.filter(({ caip2 }) => caip2 === network.caip2);
  if (deployments.some(isOpen)) {
    return new UnsupportedAnchorError(
      `${network.name} uses a newer contract than this version of @zkpay/sdk knows. ${UPDATE_SDK}`,
      'unknown-scheme',
    );
  }
  if (deployments.some(isDeployed)) {
    return new UnsupportedAnchorError(
      `The contract that this version of @zkpay/sdk knows on ${network.name} is closed for new payments. ${UPDATE_SDK}`,
      'not-deployed',
    );
  }
  const open = findOpenNetworks(chains).map(({ slug }) => slug).join(', ');
  return new UnsupportedAnchorError(
    `This version of @zkpay/sdk cannot create payments on ${network.name} yet. Networks that are open: ${open}`,
    'not-deployed',
  );
}

function isListedAsClosed(
  chains: Chains,
  network: Network,
  adapter: AnyFamilyAdapter,
  { scheme, anchor, constants }: VerifiedAnchor,
): boolean {
  const deployment = findDeployment(chains, network, scheme);
  if (deployment === undefined || !isDeployed(deployment) || isOpen(deployment)) return false;
  if (deployment.rootId !== undefined && constants['rootId'] === deployment.rootId) return true;
  return matchesDeploymentAnchor(adapter, network, deployment, anchor) !== undefined;
}

export function anchorForNewPayment(
  chains: Chains,
  network: Network,
  adapter: AnyFamilyAdapter,
  override?: VerifiedAnchor,
): VerifiedAnchor {
  if (override !== undefined) {
    if (!isListedAsClosed(chains, network, adapter, override)) return override;
    throw new UnsupportedAnchorError(
      `The contract that anchorOverrides names on ${network.name} is closed for new payments. Leave it out to use the open one`,
      'not-deployed',
    );
  }
  for (const scheme of adapter.schemes.toSorted((a, b) => b - a)) {
    const deployment = findOpenDeployment(chains, network, scheme);
    if (deployment !== undefined) {
      const candidates = activeAnchors(deployment);
      const chosen = candidates[randomIndex(candidates.length)] ?? deployment.anchor;
      return toAnchor(adapter, network, scheme, deployment, chosen);
    }
  }
  throw notOpenError(chains, network);
}

/** A payment keeps its contract for good, whatever becomes of that contract. */
export function anchorOfPayment(
  chains: Chains,
  network: Network,
  adapter: AnyFamilyAdapter,
  scheme: number,
  expectedAnchor?: Uint8Array,
): VerifiedAnchor | undefined {
  const deployment = findDeployment(chains, network, scheme);
  if (deployment === undefined || !adapter.schemes.includes(scheme) || !isDeployed(deployment)) {
    return undefined;
  }
  if (expectedAnchor === undefined) return toAnchor(adapter, network, scheme, deployment);
  const matched = matchesDeploymentAnchor(adapter, network, deployment, expectedAnchor);
  return matched === undefined
    ? undefined
    : toAnchor(adapter, network, scheme, deployment, matched);
}

export function anchorFromRegistry(
  snapshot: Snapshot,
  family: string,
  scheme: number,
  caip2: string,
  adapters?: readonly AnyFamilyAdapter[],
  expectedAnchor?: Uint8Array,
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
  const anchor = anchorOfPayment(chains, network, adapter, scheme, expectedAnchor);
  if (anchor !== undefined) return anchor;
  throw new UnsupportedAnchorError(
    `zkpay has no ${family}/${String(scheme)} contract on ${network.name}`,
    'not-deployed',
  );
}
