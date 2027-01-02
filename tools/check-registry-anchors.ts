import { createAdapterSet, decodeId, encodeId, type AnyFamilyAdapter } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { activeAnchors, getSnapshot, isOpen, type SchemeDeployment, type Snapshot } from '@zkpay/registry';
import { getPublicRpcs } from '@zkpay/registry/public-rpcs';
import { createEip155Reader, eip155Adapter, schemeConstants } from '@zkpay/chains/evm';
import { solanaAdapter } from '@zkpay/chains/solana';
import { suiAdapter } from '@zkpay/chains/sui';

const ADAPTERS = createAdapterSet([eip155Adapter, solanaAdapter, suiAdapter]);

export interface DeploymentCheck {
  readonly network: string;
  readonly scheme: string;
  readonly problem?: string;
}

type FindRpcs = (caip2: string) => readonly string[];

function examplePayment(
  adapter: AnyFamilyAdapter,
  networkRef: Uint8Array,
  deployment: SchemeDeployment,
  anchorAddress: string,
) {
  const anchor = adapter.parseAddress(anchorAddress);
  const scheme = Number(deployment.scheme.split('/')[1]);
  const nonce = new Uint8Array(16).fill(1);
  const destination = anchor;
  return decodeId(
    encodeId({ family: adapter.code, scheme, networkRef, anchor, destination, nonce, terms: [] }),
  );
}

/** `checkAnchor` proves an EVM contract by its address alone, so this reads whether it is there. */
async function findMissingEvmContract(rpcs: readonly string[], chainId: bigint) {
  const { factory, implementation } = schemeConstants();
  const reader = createEip155Reader(rpcs, { chainId });
  const codes = await Promise.all([factory, implementation].map((each) => reader.getCode(each)));
  return codes.some((code) => code.length === 0) ? 'the contract is not deployed' : undefined;
}

async function findProblem(
  deployment: SchemeDeployment,
  { networks }: Snapshot,
  findRpcs: FindRpcs,
): Promise<string | undefined> {
  const network = networks.find(({ caip2 }) => caip2 === deployment.caip2);
  if (network === undefined) return 'the snapshot has no such network';
  const adapter = ADAPTERS.getByFamily(network.family);
  if (adapter === undefined) return `@zkpay/sdk has no adapter for ${network.family}`;
  const rpcs = findRpcs(network.caip2);
  if (rpcs.length === 0) return 'no RPC is known';

  adapter.deploymentConstants(deployment);
  const networkRef = hexToBytes(network.networkRef);
  const reader = adapter.createReader(rpcs, { network: networkRef });
  for (const anchorAddress of activeAnchors(deployment)) {
    const check = await adapter.checkAnchor(
      examplePayment(adapter, networkRef, deployment, anchorAddress),
      { reader },
    );
    if (check.status !== 'verified') return `${anchorAddress}: ${check.status}: ${check.reason}`;
    const { packageId, rootId } = check.anchor.constants;
    if (packageId !== deployment.packageId) {
      return `${anchorAddress}: the package on the chain is ${String(packageId)}`;
    }
    if (deployment.rootId !== undefined && rootId !== deployment.rootId) {
      return `${anchorAddress}: the root on the chain is ${String(rootId)}`;
    }
  }
  if (network.family !== 'eip155') return undefined;
  return findMissingEvmContract(rpcs, BigInt(network.networkRef));
}

/** The SDK trusts the registry without a chain read, so a wrong entry has to stop a release. */
export function checkActiveDeployments(
  snapshot: Snapshot,
  findRpcs: FindRpcs = getPublicRpcs,
): Promise<readonly DeploymentCheck[]> {
  const active = snapshot.schemeDeployments.filter(isOpen);
  return Promise.all(
    active.map(async (deployment) => {
      const entry = { network: deployment.caip2, scheme: deployment.scheme };
      try {
        const problem = await findProblem(deployment, snapshot, findRpcs);
        return problem === undefined ? entry : { ...entry, problem };
      } catch (error) {
        return { ...entry, problem: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
}

if (import.meta.main) {
  const checks = await checkActiveDeployments(getSnapshot());
  for (const { network, scheme, problem } of checks) {
    console.log(`${problem === undefined ? 'OK' : 'FAIL'} ${network} ${scheme} ${problem ?? ''}`.trim());
  }
  if (checks.some(({ problem }) => problem !== undefined)) process.exitCode = 1;
}
