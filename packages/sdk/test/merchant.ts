import { NETWORKS, getSnapshot, type Snapshot } from '@zkpay/registry';

/** The merchant's wallets, as in `destinations`. */
export const WALLETS = {
  evm: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC',
  solana: '7v91N7iZ9mNicL8WfG6cgSCKyRXydQjLh6UYBWwm6y1Q',
  sui: '0x5ff2c3a1c7f0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f6071829aa',
} as const;

/** The wallet of someone else. */
export const FOREIGN_WALLET = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

type Deployment = Snapshot['schemeDeployments'][number];

/** The registry with other deployments. `change` returns one deployment, several or none for each. */
export function withDeployments(
  change: (deployment: Deployment) => Deployment | readonly Deployment[],
): Snapshot {
  const snapshot = getSnapshot();
  return { ...snapshot, schemeDeployments: snapshot.schemeDeployments.flatMap(change) };
}

/** The registry with another status for the contract on one network. */
export function withStatus(caip2: string, status: Deployment['status']): Snapshot {
  return withDeployments((deployment) =>
    deployment.caip2 === caip2 ? { ...deployment, status } : deployment,
  );
}

/** The registry with a local chain that has the contract of Base Sepolia and no assets. */
export function withAnvil(): Snapshot {
  const caip2 = 'eip155:31337';
  const snapshot = withDeployments((deployment) =>
    deployment.caip2 === NETWORKS.BASE_SEPOLIA
      ? [deployment, { ...deployment, caip2 }]
      : deployment,
  );
  const networks = snapshot.networks.flatMap((network) =>
    network.caip2 === NETWORKS.BASE_SEPOLIA
      ? [network, { ...network, caip2, networkRef: '0x7a69', name: 'Anvil' }]
      : network,
  );
  return { ...snapshot, networks };
}
