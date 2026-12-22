import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromCaip2, toCaip10, toCaip19, toCaip2 } from '@zkpay/core';
import canonicalize from 'canonicalize';
import { describe, expect, it } from 'vitest';
import {
  NETWORKS,
  REGISTRY_PACKAGE_NAME,
  SNAPSHOT_SHA256,
  SPEC_REF,
  SUI_NETWORK_REF_MAP,
  createRegistryClient,
  getAsset,
  getNetwork,
  getNetworkByRef,
  getSchemeDeployment,
  getSnapshot,
  listNetworks,
  listWebhookSigners,
  type Snapshot,
} from './index.js';
import { PUBLIC_RPCS, getPublicRpcs } from './public-rpcs.js';
import { verifyInstalledSnapshot } from './verify.js';

const PKG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT_PATH = path.join(PKG_DIR, 'snapshot.json');
const FIXTURE_SNAPSHOT_PATH = path.join(PKG_DIR, 'test', 'fixture-snapshot.json');

function hexToBytes(hexWithPrefix: string): Uint8Array {
  const hex = hexWithPrefix.startsWith('0x') ? hexWithPrefix.slice(2) : hexWithPrefix;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

describe('@zkpay/registry (ARCH-04)', () => {
  it('verifies bundled snapshot.json is RFC 8785 JCS canonical with matching SNAPSHOT_SHA256', () => {
    expect(REGISTRY_PACKAGE_NAME).toBe('@zkpay/registry');
    const raw = fs.readFileSync(SNAPSHOT_PATH, 'utf8');
    expect(raw.endsWith('\n')).toBe(false);
    expect(canonicalize(JSON.parse(raw))).toBe(raw);
    const sha = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    expect(sha).toBe(SNAPSHOT_SHA256);
    expect(SPEC_REF.tag).toMatch(/^registry-v[0-9]+\.[0-9]+\.[0-9]+/);
    expect(SPEC_REF.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('exposes all 10 launch networks, 22 assets, 8 scheme deployments, live webhook signer, and ./public-rpcs', () => {
    const snap = getSnapshot();
    expect(snap.networks).toHaveLength(10);
    expect(snap.assets).toHaveLength(22);
    expect(snap.schemeDeployments).toHaveLength(8);
    expect(listWebhookSigners({ environment: 'production', status: 'active' })).toHaveLength(1);

    expect(getNetwork(NETWORKS.BASE)?.name).toBe('Base');
    expect(getNetwork(NETWORKS.SOLANA_MAINNET)?.family).toBe('solana');
    expect(getNetwork(NETWORKS.SUI_MAINNET)?.networkRef).toBe('0x35834a8a');
    expect(getNetworkByRef('eip155', hexToBytes('0x2105'))?.caip2).toBe('eip155:8453');
    expect(getNetworkByRef('sui', hexToBytes('0x35834a8a'))?.caip2).toBe('sui:mainnet');
    expect(getSchemeDeployment(NETWORKS.BASE, 'eip155/1')?.status).toBe('planned');
    expect(getSchemeDeployment(NETWORKS.BASE_SEPOLIA, 'eip155/1')?.status).toBe('active');

    // Case-insensitive ERC-20 address lookup & Sui encoded vs raw lookup resolve to the same asset
    const usdcLower = getAsset('eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913');
    const usdcChecksum = getAsset('eip155:8453/erc20:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
    expect(usdcLower?.symbol).toBe('USDC');
    expect(usdcChecksum).toBe(usdcLower);

    const suiUsdcRaw = getAsset(
      'sui:mainnet/coin:0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC',
    );
    const suiUsdcEncoded = getAsset(
      'sui:mainnet/coin:0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7%3A%3Ausdc%3A%3AUSDC',
    );
    expect(suiUsdcRaw?.symbol).toBe('USDC');
    expect(suiUsdcEncoded).toBe(suiUsdcRaw);

    // Filtering
    expect(listNetworks({ family: 'sui' })).toHaveLength(2);
    expect(listNetworks({ family: 'eip155', scheme: 'eip155/1', status: 'planned' })).toHaveLength(3);
    expect(listNetworks({ status: 'active' })).toHaveLength(5);

    // Separate non-hashed ./public-rpcs subpath covers every launch network with >= 2 RPC URLs
    for (const net of snap.networks) {
      expect(getPublicRpcs(net.caip2).length, net.caip2).toBeGreaterThanOrEqual(2);
    }
    expect(Object.keys(PUBLIC_RPCS)).toHaveLength(10);
    expect(getPublicRpcs('unknown:1')).toEqual([]);
  });

  it('supports every accessor against the 6-family active/planned fixture snapshot', () => {
    const fixture = JSON.parse(fs.readFileSync(FIXTURE_SNAPSHOT_PATH, 'utf8')) as Snapshot;
    const client = createRegistryClient(fixture);

    expect(client.listNetworks()).toHaveLength(7);
    expect(client.getNetwork('tron:728126428')?.family).toBe('tron');
    expect(client.getNetworkByRef('tron', hexToBytes('0x2b6653dc'))?.caip2).toBe('tron:728126428');
    expect(client.getNetworkByRef('tvm', hexToBytes('0xffffff11'))?.caip2).toBe('tvm:-239');
    expect(client.getNetworkByRef('near', new TextEncoder().encode('mainnet'))?.caip2).toBe(
      'near:mainnet',
    );

    expect(client.listNetworks({ status: 'active' }).map((n) => n.caip2)).toEqual(['eip155:8453']);
    expect(client.listNetworks({ scheme: 'eip155/1', status: 'planned' }).map((n) => n.caip2)).toEqual([
      'eip155:11155111',
    ]);
    expect(client.getSchemeDeployment('eip155:8453', 'eip155/1')?.status).toBe('active');
    expect(client.listWebhookSigners({ environment: 'production', status: 'active' })).toHaveLength(1);
    expect(client.listWebhookSigners({ environment: 'staging' })).toHaveLength(0);
  });

  it('returns undefined / empty arrays for unknown or malformed inputs and never throws', () => {
    expect(getNetwork('')).toBeUndefined();
    expect(getNetwork('not-a-caip2')).toBeUndefined();
    expect(getNetwork('eip155:999999999')).toBeUndefined();
    expect(getNetworkByRef('unknown-family', new Uint8Array([1]))).toBeUndefined();
    expect(getNetworkByRef('eip155', new Uint8Array(0))).toBeUndefined();
    expect(getNetworkByRef('solana', new Uint8Array(4))).toBeUndefined();
    expect(getAsset('')).toBeUndefined();
    expect(getAsset('not-a-caip19')).toBeUndefined();
    expect(getAsset('eip155:8453/erc20:0x0000000000000000000000000000000000000000')).toBeUndefined();
    expect(getSchemeDeployment('eip155:8453', 'eip155/99')).toBeUndefined();
    expect(listNetworks({ family: 'unknown' })).toEqual([]);
  });

  it('verifyInstalledSnapshot passes intact snapshot and fails on 1-byte tamper or mismatched --expect', () => {
    const ok = verifyInstalledSnapshot();
    expect(ok.ok).toBe(true);
    expect(ok.line).toContain(SNAPSHOT_SHA256);
    expect(ok.line).toContain(SPEC_REF.tag);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-reg-verify-'));
    try {
      const expectFile = path.join(tmpDir, 'registry.sha256');
      fs.writeFileSync(expectFile, `${SNAPSHOT_SHA256}\n`, 'utf8');
      expect(verifyInstalledSnapshot({ expectFile }).ok).toBe(true);

      const wrongExpect = path.join(tmpDir, 'wrong.sha256');
      fs.writeFileSync(wrongExpect, `${'0'.repeat(64)}\n`, 'utf8');
      expect(verifyInstalledSnapshot({ expectFile: wrongExpect }).ok).toBe(false);

      const tampered = path.join(tmpDir, 'snapshot.json');
      const raw = fs.readFileSync(SNAPSHOT_PATH, 'utf8');
      fs.writeFileSync(tampered, `${raw} `, 'utf8');
      const tamperRes = verifyInstalledSnapshot({ snapshotPath: tampered });
      expect(tamperRes.ok).toBe(false);
      expect(tamperRes.error).toContain('does not match bundled SNAPSHOT_SHA256');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ID-07: maps every launch network and asset in the registry through @zkpay/core CAIP functions without loss', () => {
    expect(SUI_NETWORK_REF_MAP).toEqual({
      '35834a8a': 'sui:mainnet',
      '4c78adac': 'sui:testnet',
    });

    const snap = getSnapshot();
    for (const net of snap.networks) {
      const refBytes = hexToBytes(net.networkRef);
      const caip2 = toCaip2(net.family, refBytes, SUI_NETWORK_REF_MAP);
      expect(caip2, `toCaip2(${net.caip2})`).toBe(net.caip2);

      // Lossless reverse check for every non-Solana family (Solana CAIP-2 truncates 32B genesis hash).
      if (net.family !== 'solana') {
        const parsed = fromCaip2(net.caip2, SUI_NETWORK_REF_MAP);
        expect(parsed?.family, `fromCaip2(${net.caip2})`).toBe(net.family);
        expect(`0x${Buffer.from(parsed?.networkRef ?? []).toString('hex')}`).toBe(net.networkRef);
      }

      // CAIP-10 spot check
      expect(toCaip10(net.family, refBytes, 'sample-addr', SUI_NETWORK_REF_MAP)).toBe(
        `${net.caip2}:sample-addr`,
      );
    }

    // Verify native and token CAIP-19 mapping for every launch asset
    for (const asset of snap.assets) {
      const net = getNetwork(asset.network);
      expect(net).toBeDefined();
      if (net === undefined) continue;
      const refBytes = hexToBytes(net.networkRef);

      if (asset.contract === null) {
        expect(toCaip19(net.family, refBytes, undefined, SUI_NETWORK_REF_MAP)).toBe(asset.id);
      } else if (net.family === 'eip155') {
        expect(toCaip19('eip155', refBytes, hexToBytes(asset.contract))).toBe(asset.id);
      } else if (net.family === 'sui') {
        expect(
          toCaip19('sui', refBytes, new TextEncoder().encode(asset.contract), SUI_NETWORK_REF_MAP),
        ).toBe(asset.id);
      }
    }
  });
});
