import {
  UnsupportedAnchorError,
  UnsupportedFamilyError,
  UnsupportedSchemeError,
  type AnyFamilyAdapter,
  type VerifiedAnchor,
} from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { NETWORKS, getSnapshot, type Snapshot } from '@zkpay/registry';
import { describe, expect, it } from 'vitest';
import { withDeployments, withStatus } from '../test/merchant.js';
import { anchorForNewPayment, anchorFromRegistry, anchorOfPayment } from './anchors.js';
import { adapterOn, createChains, type Chains } from './chains.js';
import { eip155Adapter } from './evm/index.js';
import { resolveNetwork } from './networks.js';

const { BASE_SEPOLIA, SOLANA_DEVNET, SUI_TESTNET } = NETWORKS;

function evmAdapter(schemes: readonly number[]): AnyFamilyAdapter {
  return { ...(eip155Adapter as unknown as AnyFamilyAdapter), schemes };
}

function anchorOnBaseSepolia(chains: Chains): VerifiedAnchor {
  const network = resolveNetwork(chains.registry, 'base-sepolia');
  return anchorForNewPayment(chains, network, adapterOn(chains, network));
}

function withSecondScheme(first: string, second: string): Snapshot {
  return withDeployments((deployment) =>
    deployment.caip2 === BASE_SEPOLIA
      ? [
          { ...deployment, status: first },
          { ...deployment, status: second, scheme: 'eip155/2' },
        ]
      : deployment,
  );
}

describe('the contract for a new payment', () => {
  it('is the one that the registry lists as open', () => {
    expect(anchorOnBaseSepolia(createChains())).toMatchObject({
      family: 'eip155',
      scheme: 1,
      network: hexToBytes('014a34'),
      source: 'registry',
    });
  });

  it.each([
    ['the newest open one', withSecondScheme('active', 'active'), [1, 2], 2],
    ['an older one while the newest is not open yet', withSecondScheme('active', 'planned'), [1, 2], 1],
    ['the newest that the SDK knows', withSecondScheme('active', 'active'), [1], 1],
  ])('is %s', (_label, snapshot, schemes, scheme) => {
    const chains = createChains(snapshot, [evmAdapter(schemes)]);

    expect(anchorOnBaseSepolia(chains).scheme).toBe(scheme);
  });

  it.each(['issuance-closed', 'recovery-only', 'a-later-status'])('is never one that is %s', (status) => {
    const chains = createChains(withStatus(BASE_SEPOLIA, status));

    expect(() => anchorOnBaseSepolia(chains)).toThrow(
      'The contract that this version of @zkpay/sdk knows on Base Sepolia is closed for new payments. Update @zkpay/sdk to the latest version.',
    );
  });

  it.each(['issuance-closed', 'recovery-only'])(
    'is not one that the caller picked either when it is %s',
    (status) => {
      const chains = createChains(withStatus(BASE_SEPOLIA, status));
      const network = resolveNetwork(chains.registry, 'base-sepolia');
      const adapter = adapterOn(chains, network);
      const picked = anchorOfPayment(chains, network, adapter, 1);

      expect(() => anchorForNewPayment(chains, network, adapter, picked)).toThrow(
        'is closed for new payments',
      );
    },
  );

  it('can be an own one while the listed one is closed', () => {
    const chains = createChains(withStatus(BASE_SEPOLIA, 'issuance-closed'));
    const network = resolveNetwork(chains.registry, 'base-sepolia');
    const own = { ...anchorOnBaseSepolia(createChains()), anchor: new Uint8Array(20).fill(7) };

    expect(anchorForNewPayment(chains, network, adapterOn(chains, network), own)).toBe(own);
  });

  it('can be one that the registry does not list', () => {
    const chains = createChains(withStatus(BASE_SEPOLIA, 'planned'));
    const network = resolveNetwork(chains.registry, 'base-sepolia');
    const own = anchorOnBaseSepolia(createChains());

    expect(anchorForNewPayment(chains, network, adapterOn(chains, network), own)).toBe(own);
  });

  it('needs an update when only a newer one is open', () => {
    const chains = createChains(withSecondScheme('issuance-closed', 'active'));

    expect(() => anchorOnBaseSepolia(chains)).toThrow(
      'Base Sepolia uses a newer contract than this version of @zkpay/sdk knows. Update @zkpay/sdk to the latest version.',
    );
  });

  it('does not exist on a network that is not open, and the error names the open ones', () => {
    const chains = createChains(withStatus(BASE_SEPOLIA, 'planned'));

    expect(() => anchorOnBaseSepolia(chains)).toThrow(
      new UnsupportedAnchorError(
        'This version of @zkpay/sdk cannot create payments on Base Sepolia yet. Networks that are open: sepolia, bnb-testnet, solana-devnet, sui-testnet',
        'not-deployed',
      ),
    );
  });
});

describe('the contract of a payment that exists already', () => {
  const find = (snapshot: Snapshot, scheme = 1): VerifiedAnchor | undefined => {
    const chains = createChains(snapshot);
    const network = resolveNetwork(chains.registry, 'base-sepolia');
    return anchorOfPayment(chains, network, adapterOn(chains, network), scheme);
  };

  it.each(['active', 'issuance-closed', 'recovery-only', 'a-later-status'])('is known while it is %s', (status) => {
    expect(find(withStatus(BASE_SEPOLIA, status))?.scheme).toBe(1);
  });

  it('is not known before it is deployed', () => {
    expect(find(withStatus(BASE_SEPOLIA, 'planned'))).toBeUndefined();
  });

  it('is not known when the SDK has no code for its scheme', () => {
    expect(find(withSecondScheme('active', 'active'), 2)).toBeUndefined();
  });
});

describe('anchorFromRegistry', () => {
  it('returns what a sweep on Solana needs', () => {
    expect(anchorFromRegistry(getSnapshot(), 'solana', 1, SOLANA_DEVNET).constants).toMatchObject({
      programId: '5aWmXKYqdefpqHNAjMrg4pSJVrMP85ikTDQvE4xE4PNq',
    });
  });

  it('returns what a sweep on Sui needs', () => {
    expect(anchorFromRegistry(getSnapshot(), 'sui', 1, SUI_TESTNET).constants).toMatchObject({
      registryId: '0xc5917c590dc622e957c1f83c6e888c81be8822aa5111312d7d460eb07f8e1788',
      packageId: '0x7722b724eea283751a6d47cb99ad8f03b28a880cf44d6e85f5e9e40be31cd856',
    });
  });

  it.each([
    ['eip155', BASE_SEPOLIA, { anchor: `0x${'22'.repeat(20)}` }],
    ['solana', SOLANA_DEVNET, { treasury: '7v91N7iZ9mNicL8WfG6cgSCKyRXydQjLh6UYBWwm6y1Q' }],
    ['solana', SOLANA_DEVNET, { treasury: '' }],
  ])('refuses an %s contract that this SDK does not know: %s %j', (family, caip2, change) => {
    const snapshot = withDeployments((deployment) =>
      deployment.caip2 === caip2 ? { ...deployment, ...change } : deployment,
    );

    expect(() => anchorFromRegistry(snapshot, family, 1, caip2)).toThrow(
      expect.objectContaining({
        name: 'UnsupportedAnchorError',
        reason: 'anchor-mismatch',
        message: expect.stringMatching(
          /does not know the \w+ \w+\. Update @zkpay\/sdk to the latest version\.$/,
        ) as string,
      }) as Error,
    );
  });

  it.each([
    ['eip155', 'eip155:31337'],
    ['solana', BASE_SEPOLIA],
  ])('refuses a network that is not %s: %s', (family, caip2) => {
    expect(() => anchorFromRegistry(getSnapshot(), family, 1, caip2)).toThrow(
      new UnsupportedAnchorError(
        `The registry has no ${family} network "${caip2}"`,
        'network-mismatch',
      ),
    );
  });

  it('refuses a scheme that the SDK has no code for', () => {
    expect(() => anchorFromRegistry(getSnapshot(), 'eip155', 2, BASE_SEPOLIA)).toThrow(
      UnsupportedSchemeError,
    );
  });

  it.each(['issuance-closed', 'recovery-only'])(
    'finds a contract that is %s, because its payments stay',
    (status) => {
      const snapshot = withStatus(BASE_SEPOLIA, status);

      expect(anchorFromRegistry(snapshot, 'eip155', 1, BASE_SEPOLIA)).toEqual(
        anchorFromRegistry(getSnapshot(), 'eip155', 1, BASE_SEPOLIA),
      );
    },
  );

  it('refuses a contract that is not deployed', () => {
    const snapshot = withStatus(BASE_SEPOLIA, 'planned');

    expect(() => anchorFromRegistry(snapshot, 'eip155', 1, BASE_SEPOLIA)).toThrow(
      new UnsupportedAnchorError('zkpay has no eip155/1 contract on Base Sepolia', 'not-deployed'),
    );
  });

  it('needs an adapter for the family', () => {
    expect(() => anchorFromRegistry(getSnapshot(), 'eip155', 1, BASE_SEPOLIA, [])).toThrow(
      UnsupportedFamilyError,
    );
  });
});
