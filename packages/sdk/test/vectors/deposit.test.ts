import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodeId,
  digest,
  type AnyFamilyAdapter,
  type SolanaAccountInfo,
  type SolanaReader,
  type SuiObjectInfo,
  type SuiPackageInfo,
  type SuiReader,
} from '@zkpay/core';
import { eip155Adapter } from '../../src/evm/index.js';
import { deriveSolanaAta, parseSolanaAddress, solanaAdapter } from '../../src/solana/index.js';
import { suiAdapter, type SuiObjectMetadata } from '../../src/sui/index.js';
import { describe, expect, it } from 'vitest';

interface DepositVectorCase {
  readonly name: string;
  readonly id: string;
  readonly network: string;
  readonly digest: string;
  readonly destination: string;
  readonly anchorCheck: { readonly status: 'verified' | 'unsupported'; readonly reason?: string };
  readonly chainRead?: Readonly<Record<string, unknown>>;
  readonly deposit: string | null;
  readonly extras?: Readonly<Record<string, unknown>>;
}

interface DepositVectorFile {
  readonly fileVersion: 1;
  readonly scheme: string;
  readonly network: string;
  readonly anchor: string;
  readonly generatedFrom: string;
  readonly cases: readonly DepositVectorCase[];
}

function bytesToHex(bytes: Uint8Array): string {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function resolveDepositVectorsDir(): string {
  const envRoot = process.env['ZKPAY_SPEC_VECTORS_DIR'];
  if (typeof envRoot === 'string' && envRoot.length > 0) {
    return path.join(envRoot, 'deposit');
  }
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const workspaceRoot = path.resolve(thisDir, '..', '..', '..', '..');
  const submoduleDir = path.join(workspaceRoot, 'spec', 'vectors', 'deposit');
  if (fs.existsSync(submoduleDir) && fs.readdirSync(submoduleDir).length > 0) {
    return submoduleDir;
  }
  return path.join(workspaceRoot, 'spec-vectors', 'deposit');
}

function loadVectorFiles(depositDir: string): readonly { readonly rel: string; readonly doc: DepositVectorFile }[] {
  const out: { rel: string; doc: DepositVectorFile }[] = [];
  for (const dirEntry of fs.readdirSync(depositDir, { withFileTypes: true })) {
    if (!dirEntry.isDirectory() || dirEntry.name === 'reference') continue;
    const sub = path.join(depositDir, dirEntry.name);
    for (const f of fs.readdirSync(sub).filter((n) => n.endsWith('.json')).sort()) {
      const abs = path.join(sub, f);
      out.push({
        rel: `${dirEntry.name}/${f}`,
        doc: JSON.parse(fs.readFileSync(abs, 'utf8')) as DepositVectorFile,
      });
    }
  }
  return out;
}

function buildStrictSolanaReplayReader(chainRead: Readonly<Record<string, unknown>>): SolanaReader {
  const genesis = chainRead['getGenesisHash'];
  const accounts = (chainRead['getAccountInfo'] ?? {}) as Readonly<
    Record<
      string,
      {
        readonly lamports: string;
        readonly owner: string;
        readonly executable: boolean;
        readonly dataBase64: string;
      } | null
    >
  >;

  return {
    getGenesisHash(): Promise<string> {
      if (typeof genesis !== 'string') {
        return Promise.reject(new Error('Unrecorded getGenesisHash call'));
      }
      return Promise.resolve(genesis);
    },
    getAccountInfo(address: string): Promise<SolanaAccountInfo | null> {
      if (!(address in accounts)) {
        return Promise.reject(new Error(`Unrecorded Solana getAccountInfo(${address})`));
      }
      const entry = accounts[address];
      if (entry === null || entry === undefined) return Promise.resolve(null);
      return Promise.resolve({
        lamports: BigInt(entry.lamports),
        owner: entry.owner,
        executable: entry.executable,
        data: new Uint8Array(Buffer.from(entry.dataBase64, 'base64')),
      });
    },
    getBalance(): Promise<bigint> {
      return Promise.reject(new Error('Unrecorded Solana getBalance call'));
    },
    getTokenAccountBalance(): Promise<bigint> {
      return Promise.reject(new Error('Unrecorded Solana getTokenAccountBalance call'));
    },
    getSignaturesForAddress() {
      return Promise.reject(new Error('Unrecorded Solana getSignaturesForAddress call'));
    },
  };
}

function buildStrictSuiReplayReader(chainRead: Readonly<Record<string, unknown>>): SuiReader {
  const chainId = chainRead['chainIdentifier'];
  const objects = (chainRead['getObject'] ?? {}) as Readonly<
    Record<
      string,
      {
        readonly objectId: string;
        readonly type: string;
        readonly ownerType: string;
        readonly contentsBase64: string;
      } | null
    >
  >;
  const packages = (chainRead['getPackage'] ?? {}) as Readonly<
    Record<
      string,
      {
        readonly packageId: string;
        readonly immutable: boolean;
        readonly modulesBase64: Readonly<Record<string, string>>;
      } | null
    >
  >;

  return {
    chainIdentifier(): Promise<string> {
      if (typeof chainId !== 'string') {
        return Promise.reject(new Error('Unrecorded Sui chainIdentifier call'));
      }
      return Promise.resolve(chainId);
    },
    getObject(id: string): Promise<SuiObjectInfo | null> {
      if (!(id in objects)) {
        return Promise.reject(new Error(`Unrecorded Sui getObject(${id})`));
      }
      const entry = objects[id];
      if (entry === null || entry === undefined) return Promise.resolve(null);
      const content: SuiObjectMetadata = {
        ownerType: entry.ownerType,
        contents: new Uint8Array(Buffer.from(entry.contentsBase64, 'base64')),
      };
      return Promise.resolve({ objectId: entry.objectId, type: entry.type, content });
    },
    getPackage(id: string): Promise<SuiPackageInfo | null> {
      if (!(id in packages)) {
        return Promise.reject(new Error(`Unrecorded Sui getPackage(${id})`));
      }
      const entry = packages[id];
      if (entry === null || entry === undefined) return Promise.resolve(null);
      const modules: Record<string, Uint8Array> = {};
      for (const [modName, b64] of Object.entries(entry.modulesBase64)) {
        modules[modName] = new Uint8Array(Buffer.from(b64, 'base64'));
      }
      return Promise.resolve({
        packageId: entry.packageId,
        modules,
        immutable: entry.immutable,
      });
    },
    listCoins() {
      return Promise.reject(new Error('Unrecorded Sui listCoins call'));
    },
    getBalance() {
      return Promise.reject(new Error('Unrecorded Sui getBalance call'));
    },
  };
}

interface SchemeReplay {
  readonly adapter: AnyFamilyAdapter;
  readonly buildReader?: (chainRead: Readonly<Record<string, unknown>>) => unknown;
}

const REPLAY_BY_SCHEME: Readonly<Record<string, SchemeReplay>> = {
  'eip155/1': { adapter: eip155Adapter },
  'solana/1': { adapter: solanaAdapter, buildReader: buildStrictSolanaReplayReader },
  'sui/1': { adapter: suiAdapter, buildReader: buildStrictSuiReplayReader },
};

function replayForScheme(scheme: string): SchemeReplay {
  const replay = REPLAY_BY_SCHEME[scheme];
  if (replay === undefined) throw new Error(`No adapter for scheme ${scheme}`);
  return replay;
}

function expectRecordedExtras(scheme: string, depositRaw: Uint8Array, actual: unknown, c: DepositVectorCase): void {
  if (scheme === 'sui/1') {
    expect(actual).toEqual(c.extras);
    return;
  }
  const { ata, mint, tokenProgram } = c.extras ?? {};
  if (typeof ata === 'string' && typeof mint === 'string' && typeof tokenProgram === 'string') {
    const derived = deriveSolanaAta(
      depositRaw,
      parseSolanaAddress(tokenProgram),
      parseSolanaAddress(mint),
    );
    expect(derived.address).toBe(ata);
  }
}

describe('spec deposit golden vectors across all launch adapters (TEST-03)', () => {
  const vectorFiles = loadVectorFiles(resolveDepositVectorsDir());

  it('loads all 5 Phase-1 launch testnet vector files', () => {
    expect(vectorFiles.map((f) => f.rel)).toEqual([
      'eip155-1/eip155_11155111.json',
      'eip155-1/eip155_84532.json',
      'eip155-1/eip155_97.json',
      'solana-1/solana_EtWTRABZaYq6iMfeYKouRu166VU2xqa1.json',
      'sui-1/sui_testnet.json',
    ]);
  });

  describe.each(vectorFiles)('$rel', ({ doc }) => {
    const { adapter, buildReader } = replayForScheme(doc.scheme);

    it.each(doc.cases)('$name', async (c) => {
      const decoded = decodeId(c.id);
      expect(bytesToHex(digest(decoded.payload))).toBe(c.digest);
      expect(bytesToHex(decoded.fields.destination)).toBe(c.destination);

      if (buildReader !== undefined) {
        expect(await adapter.checkAnchor(decoded)).toEqual({
          status: 'unchecked',
          reason: 'no-reader',
        });
      }
      const reader = buildReader?.(c.chainRead ?? {});
      const check = await adapter.checkAnchor(decoded, { reader });

      if (c.anchorCheck.status !== 'verified') {
        expect(check).toEqual(c.anchorCheck);
        expect(c.deposit).toBeNull();
        return;
      }
      if (check.status !== 'verified') {
        throw new Error(`The recorded anchor is ${check.status} (${check.reason})`);
      }
      expect(bytesToHex(check.anchor.anchor)).toBe(doc.anchor);
      expect(bytesToHex(check.anchor.network)).toBe(bytesToHex(decoded.fields.networkRef));

      const deposit = await adapter.deriveDeposit(decoded, check.anchor);
      expect(deposit.address).toBe(c.deposit);
      expectRecordedExtras(doc.scheme, deposit.raw, deposit.extras, c);
    });
  });
});
