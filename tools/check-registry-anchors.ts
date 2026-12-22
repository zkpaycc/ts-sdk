import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FAMILY_CODES,
  createAdapterSet,
  decodeId,
  encodeId,
  type AnyFamilyAdapter,
} from '../packages/core/dist/index.js';
import { eip155Adapter } from '../packages/family-evm/dist/index.js';
import { solanaAdapter } from '../packages/family-solana/dist/index.js';
import { suiAdapter } from '../packages/family-sui/dist/index.js';
import { getSnapshot, type Snapshot } from '../packages/registry/dist/index.js';
import { getPublicRpcs } from '../packages/registry/dist/public-rpcs.js';

export interface AnchorGateEntry {
  readonly caip2: string;
  readonly scheme: string;
  readonly family: string;
  readonly status: 'verified' | 'unsupported' | 'unchecked' | 'error';
  readonly reason?: string;
}

export interface AnchorGateResult {
  readonly ok: boolean;
  readonly checked: readonly AnchorGateEntry[];
  readonly skippedPlanned: number;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: "${hex}"`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function caip2ToEnvVarName(caip2: string, prefix = 'ZKPAY_RPC_'): string {
  return `${prefix}${caip2.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase()}`;
}

function defaultTestDestination(family: string): Uint8Array {
  if (family === 'eip155' || family === 'tron') {
    const out = new Uint8Array(20);
    out[19] = 0x11;
    return out;
  }
  const out = new Uint8Array(32);
  out[31] = 0x11;
  return out;
}

function parseSchemeNumber(scheme: string): { readonly family: string; readonly version: number } | null {
  const match = /^([a-z0-9-]+)\/([0-9]+)$/.exec(scheme);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  return { family: match[1], version: Number.parseInt(match[2], 10) };
}

function familyCodeForName(family: string): number | undefined {
  const codes: Readonly<Record<string, number>> = FAMILY_CODES;
  return codes[family];
}

export const DEFAULT_PUBLISHED_ADAPTERS: readonly AnyFamilyAdapter[] = [
  eip155Adapter,
  solanaAdapter,
  suiAdapter,
];

/**
 * Verifies every `active` scheme deployment in a registry snapshot against its published
 * family adapter and a live chain reader (`SDK-17`).
 * Blocks release on:
 * - any `active` deployment whose family has no published adapter
 * - any missing RPC URL for an `active` deployment
 * - any `checkAnchor` result other than `'verified'`
 */
export async function verifyRegistryAnchors(
  snapshot: Snapshot,
  rpcByCaip2: Readonly<Record<string, string | readonly string[] | undefined>>,
  adapters: readonly AnyFamilyAdapter[] = DEFAULT_PUBLISHED_ADAPTERS,
): Promise<AnchorGateResult> {
  const adapterSet = createAdapterSet(adapters);
  const networkByCaip2 = new Map(snapshot.networks.map((n) => [n.caip2, n]));
  const checked: AnchorGateEntry[] = [];
  let skippedPlanned = 0;

  for (const dep of snapshot.schemeDeployments) {
    if (dep.status !== 'active') {
      skippedPlanned += 1;
      continue;
    }

    const net = networkByCaip2.get(dep.caip2);
    if (net === undefined) {
      checked.push({
        caip2: dep.caip2,
        scheme: dep.scheme,
        family: 'unknown',
        status: 'error',
        reason: 'network-missing-in-snapshot',
      });
      continue;
    }

    const parsedScheme = parseSchemeNumber(dep.scheme);
    const familyCode = familyCodeForName(net.family);
    if (parsedScheme === null || familyCode === undefined) {
      checked.push({
        caip2: dep.caip2,
        scheme: dep.scheme,
        family: net.family,
        status: 'error',
        reason: 'unknown-family-or-scheme',
      });
      continue;
    }

    const adapter = adapterSet.getByCode(familyCode);
    if (adapter === undefined) {
      checked.push({
        caip2: dep.caip2,
        scheme: dep.scheme,
        family: net.family,
        status: 'error',
        reason: 'no-published-adapter',
      });
      continue;
    }

    const rpc = rpcByCaip2[dep.caip2];
    const hasRpc =
      (typeof rpc === 'string' && rpc.trim().length > 0) ||
      (Array.isArray(rpc) && rpc.length > 0);
    if (!hasRpc) {
      checked.push({
        caip2: dep.caip2,
        scheme: dep.scheme,
        family: net.family,
        status: 'error',
        reason: `missing-rpc-url:${caip2ToEnvVarName(dep.caip2)}`,
      });
      continue;
    }

    let anchorBytes: Uint8Array;
    try {
      anchorBytes = adapter.parseAddress(dep.anchor);
    } catch {
      checked.push({
        caip2: dep.caip2,
        scheme: dep.scheme,
        family: net.family,
        status: 'error',
        reason: 'invalid-anchor-address',
      });
      continue;
    }

    const networkRefBytes = hexToBytes(net.networkRef);
    const testIdText = encodeId({
      family: familyCode,
      scheme: parsedScheme.version,
      networkRef: networkRefBytes,
      anchor: anchorBytes,
      destination: defaultTestDestination(net.family),
      nonce: new Uint8Array(16).fill(0x5a),
      terms: [],
    });
    const decoded = decodeId(testIdText);
    const reader = adapter.createReader(rpc);

    try {
      const result = await adapter.checkAnchor(decoded, { reader });
      if (result.status === 'verified') {
        checked.push({
          caip2: dep.caip2,
          scheme: dep.scheme,
          family: net.family,
          status: 'verified',
        });
      } else {
        checked.push({
          caip2: dep.caip2,
          scheme: dep.scheme,
          family: net.family,
          status: result.status,
          reason: result.reason,
        });
      }
    } catch {
      checked.push({
        caip2: dep.caip2,
        scheme: dep.scheme,
        family: net.family,
        status: 'unchecked',
        reason: 'reader-failed',
      });
    }
  }

  const ok = checked.every((entry) => entry.status === 'verified');
  return { ok, checked, skippedPlanned };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let snapshotPath: string | undefined;
  let envPrefix = 'ZKPAY_RPC_';

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = args[i + 1];
    if (arg === '--snapshot' && next !== undefined) {
      snapshotPath = path.resolve(process.cwd(), next);
      i += 1;
    } else if (arg === '--rpc-env-prefix' && next !== undefined) {
      envPrefix = next;
      i += 1;
    } else if (arg !== undefined) {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  const snapshot: Snapshot =
    snapshotPath !== undefined
      ? (JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as Snapshot)
      : getSnapshot();

  const rpcByCaip2: Record<string, string | readonly string[]> = {};
  for (const net of snapshot.networks) {
    const envName = caip2ToEnvVarName(net.caip2, envPrefix);
    const val = process.env[envName];
    if (val !== undefined && val.trim().length > 0) {
      rpcByCaip2[net.caip2] = val.trim();
    } else {
      const publicRpcs = getPublicRpcs(net.caip2);
      if (publicRpcs.length > 0) {
        rpcByCaip2[net.caip2] = publicRpcs;
      }
    }
  }

  const res = await verifyRegistryAnchors(snapshot, rpcByCaip2);
  for (const entry of res.checked) {
    const suffix = entry.reason !== undefined ? ` (${entry.reason})` : '';
    console.log(`${entry.caip2} ${entry.scheme} ${entry.status}${suffix}`);
  }
  console.log(
    `Checked ${String(res.checked.length)} active deployment(s), skipped ${String(res.skippedPlanned)} non-active deployment(s).`,
  );

  if (!res.ok) {
    process.exitCode = 1;
  }
}

const currentFile = fileURLToPath(import.meta.url);
const entryArg = process.argv[1];
if (entryArg !== undefined && path.resolve(entryArg) === currentFile) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
