import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AnyFamilyAdapter, SuiReader } from '../packages/core/dist/index.js';
import {
  eip155Adapter,
  schemeConstants as evmSchemeConstants,
} from '../packages/family-evm/dist/index.js';
import {
  parseSuiAddress,
  patchMoveModuleSelfAddress,
  schemeConstants as suiSchemeConstants,
  suiAdapter,
} from '../packages/family-sui/dist/index.js';
import { getSnapshot, type Snapshot } from '../packages/registry/dist/index.js';
import {
  caip2ToEnvVarName,
  verifyRegistryAnchors,
} from './check-registry-anchors.ts';

function loadSuiCommittedModule(): Uint8Array {
  const genPath = path.resolve(
    process.cwd(),
    'packages/family-sui/src/schemes/sui-1.gen.ts',
  );
  const src = fs.readFileSync(genPath, 'utf8');
  const match = /modulesBase64:\s*Object\.freeze\(\[\s*["']([^"']+)["']/.exec(src);
  if (match?.[1] === undefined) {
    throw new Error('Could not read modulesBase64 from sui-1.gen.ts');
  }
  return Uint8Array.from(Buffer.from(match[1], 'base64'));
}

function makeScratchSnapshot(overrides: {
  readonly schemeDeployments: Snapshot['schemeDeployments'];
  readonly networks?: Snapshot['networks'];
}): Snapshot {
  const base = getSnapshot();
  return {
    ...base,
    ...(overrides.networks !== undefined ? { networks: overrides.networks } : {}),
    schemeDeployments: overrides.schemeDeployments,
  };
}

describe('SDK-17 check-registry-anchors gate', () => {
  it('maps CAIP-2 identifiers to uppercase environment variable names', () => {
    expect(caip2ToEnvVarName('eip155:8453')).toBe('ZKPAY_RPC_EIP155_8453');
    expect(caip2ToEnvVarName('sui:testnet')).toBe('ZKPAY_RPC_SUI_TESTNET');
    expect(caip2ToEnvVarName('solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1')).toBe(
      'ZKPAY_RPC_SOLANA_ETWTRABZAYQ6IMFEYKOURU166VU2XQA1',
    );
  });

  it('passes when all active eip155/1 deployments match the compiled factory and skips planned ones', async () => {
    const factory = evmSchemeConstants().factory;
    const snap = makeScratchSnapshot({
      schemeDeployments: [
        {
          caip2: 'eip155:8453',
          scheme: 'eip155/1',
          anchor: factory,
          status: 'active',
          deployTx: '0x00',
          deployBlock: 1,
          treasury: evmSchemeConstants().treasury,
        },
        {
          caip2: 'eip155:1',
          scheme: 'eip155/1',
          anchor: 'TBD-EVM-09',
          status: 'planned',
          deployTx: 'TBD-EVM-09',
          deployBlock: 0,
          treasury: 'TBD-SEC-05',
        },
      ],
    });

    const result = await verifyRegistryAnchors(snap, {
      'eip155:8453': 'http://127.0.0.1:8545',
    });
    expect(result.ok).toBe(true);
    expect(result.skippedPlanned).toBe(1);
    expect(result.checked).toEqual([
      {
        caip2: 'eip155:8453',
        scheme: 'eip155/1',
        family: 'eip155',
        status: 'verified',
      },
    ]);
  });

  it('fails with unsupported when an active eip155/1 anchor is altered by one byte', async () => {
    const factory = evmSchemeConstants().factory;
    const lastHex = factory.slice(-2);
    const flipped = (Number.parseInt(lastHex, 16) ^ 0x01).toString(16).padStart(2, '0');
    const tampered = `${factory.slice(0, -2)}${flipped}`.toLowerCase();

    const snap = makeScratchSnapshot({
      schemeDeployments: [
        {
          caip2: 'eip155:8453',
          scheme: 'eip155/1',
          anchor: tampered,
          status: 'active',
          deployTx: '0x00',
          deployBlock: 1,
          treasury: evmSchemeConstants().treasury,
        },
      ],
    });

    const result = await verifyRegistryAnchors(snap, {
      'eip155:8453': 'http://127.0.0.1:8545',
    });
    expect(result.ok).toBe(false);
    expect(result.checked[0]).toMatchObject({
      caip2: 'eip155:8453',
      scheme: 'eip155/1',
      status: 'unsupported',
      reason: 'anchor-mismatch',
    });
  });

  it('verifies an active sui/1 testnet deployment and fails when its anchor is tampered by one byte', async () => {
    const committedModule = loadSuiCommittedModule();
    const pkgId =
      '0x0000000000000000000000000000000000000000000000000000000000abcdef';
    const regId =
      '0x0000000000000000000000000000000000000000000000000000000000123456';
    const badRegId =
      '0x0000000000000000000000000000000000000000000000000000000000123457';
    const treasury = suiSchemeConstants().treasury;
    const registryContents = new Uint8Array([
      ...parseSuiAddress(regId),
      ...parseSuiAddress(treasury),
    ]);
    const patchedModule = patchMoveModuleSelfAddress(committedModule, parseSuiAddress(pkgId));

    const mockSuiReader: SuiReader = {
      chainIdentifier: () => Promise.resolve('4c78adac'), // sui:testnet networkRef
      getObject: (id) =>
        Promise.resolve(
          id === regId
            ? {
                objectId: regId,
                type: `${pkgId}::deposit::Registry`,
                content: { ownerType: 'Shared', contents: registryContents },
              }
            : null,
        ),
      getPackage: (id) =>
        Promise.resolve(
          id === pkgId
            ? {
                packageId: pkgId,
                modules: { deposit: patchedModule },
                immutable: true,
              }
            : null,
        ),
      listCoins: () => Promise.resolve([]),
      getBalance: () =>
        Promise.resolve({ totalBalance: 0n, coinObjectsBalance: 0n, addressBalance: 0n }),
    };

    const suiAdapterWithMockReader: AnyFamilyAdapter = {
      ...(suiAdapter as unknown as AnyFamilyAdapter),
      createReader: () => mockSuiReader,
    };

    const validSnap = makeScratchSnapshot({
      schemeDeployments: [
        {
          caip2: 'sui:testnet',
          scheme: 'sui/1',
          anchor: regId,
          status: 'active',
          deployTx: '0x00',
          deployBlock: 1,
          treasury,
        },
      ],
    });

    const validRes = await verifyRegistryAnchors(
      validSnap,
      { 'sui:testnet': 'http://127.0.0.1:9000' },
      [eip155Adapter, suiAdapterWithMockReader],
    );
    expect(validRes.ok).toBe(true);
    expect(validRes.checked[0]?.status).toBe('verified');

    const tamperedSnap = makeScratchSnapshot({
      schemeDeployments: [
        {
          caip2: 'sui:testnet',
          scheme: 'sui/1',
          anchor: badRegId,
          status: 'active',
          deployTx: '0x00',
          deployBlock: 1,
          treasury,
        },
      ],
    });
    const tamperedRes = await verifyRegistryAnchors(
      tamperedSnap,
      { 'sui:testnet': 'http://127.0.0.1:9000' },
      [eip155Adapter, suiAdapterWithMockReader],
    );
    expect(tamperedRes.ok).toBe(false);
    expect(tamperedRes.checked[0]).toMatchObject({
      caip2: 'sui:testnet',
      scheme: 'sui/1',
      status: 'unsupported',
      reason: 'not-deployed',
    });
  });

  it('fails with no-published-adapter when a tvm deployment is marked active', async () => {
    const base = getSnapshot();
    const snap = makeScratchSnapshot({
      networks: [
        ...base.networks,
        {
          caip2: 'tvm:-3',
          family: 'tvm',
          name: 'TON Testnet',
          networkRef: '0xfffffffd',
          testnet: true,
          finality: { kind: 'checkpoint', value: null, reorgWindow: 1 },
          capabilities: {},
          explorers: [{ base: 'https://testnet.tonviewer.com', tx: '/transaction/{hash}', address: '/{address}' }],
          sources: { finality: 'https://docs.ton.org' },
        },
      ],
      schemeDeployments: [
        {
          caip2: 'tvm:-3',
          scheme: 'tvm/1',
          anchor: '0x' + 'aa'.repeat(32),
          status: 'active',
          deployTx: '0x00',
          deployBlock: 1,
          treasury: '0x' + 'bb'.repeat(32),
        },
      ],
    });

    const result = await verifyRegistryAnchors(snap, {
      'tvm:-3': 'https://testnet.toncenter.com/api/v2/jsonRPC',
    });
    expect(result.ok).toBe(false);
    expect(result.checked[0]).toMatchObject({
      caip2: 'tvm:-3',
      scheme: 'tvm/1',
      family: 'tvm',
      status: 'error',
      reason: 'no-published-adapter',
    });
  });

  it('fails with missing-rpc-url when an active deployment has no RPC configured', async () => {
    const factory = evmSchemeConstants().factory;
    const snap = makeScratchSnapshot({
      schemeDeployments: [
        {
          caip2: 'eip155:8453',
          scheme: 'eip155/1',
          anchor: factory,
          status: 'active',
          deployTx: '0x00',
          deployBlock: 1,
          treasury: evmSchemeConstants().treasury,
        },
      ],
    });

    const result = await verifyRegistryAnchors(snap, {});
    expect(result.ok).toBe(false);
    expect(result.checked[0]).toMatchObject({
      caip2: 'eip155:8453',
      status: 'error',
      reason: 'missing-rpc-url:ZKPAY_RPC_EIP155_8453',
    });
  });

  it('zkpay-registry verify reports package version, SPEC_REF tag+commit, and sha256 on one line', () => {
    const cliPath = path.resolve(process.cwd(), 'packages/registry/dist/cli.js');
    const out = execFileSync(process.execPath, [cliPath, 'verify'], {
      encoding: 'utf8',
    }).trim();
    expect(out).toMatch(
      /^@zkpay\/registry@\S+ spec=\S+@[0-9a-f]{40} sha256=[0-9a-f]{64}$/,
    );
  });
});
