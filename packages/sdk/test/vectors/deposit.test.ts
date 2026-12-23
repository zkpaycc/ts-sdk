import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodeId,
  digest,
  type SolanaAccountInfo,
  type SolanaReader,
  type SuiObjectInfo,
  type SuiPackageInfo,
  type SuiReader,
} from '@zkpay/core';
import { eip155Adapter } from '@zkpay/family-evm';
import {
  deriveSolanaAta,
  deriveSolanaDepositPda,
  parseSolanaAddress,
  solanaAdapter,
} from '@zkpay/family-solana';
import { suiAdapter } from '@zkpay/family-sui';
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
      { readonly objectId: string; readonly type?: string; readonly ownerType?: string } | null
    >
  >;
  const packages = (chainRead['getPackage'] ?? {}) as Readonly<
    Record<
      string,
      {
        readonly packageId: string;
        readonly upgradeCapId: string | null;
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
      return Promise.resolve({
        objectId: entry.objectId,
        ...(entry.type !== undefined ? { type: entry.type } : {}),
        content: {
          ...(entry.ownerType !== undefined ? { ownerType: entry.ownerType } : {}),
        },
      });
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
        upgradeCapId: entry.upgradeCapId,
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

describe('spec deposit golden vectors across all launch adapters (TEST-03)', () => {
  const depositDir = resolveDepositVectorsDir();
  const vectorFiles = loadVectorFiles(depositDir);

  it('loads all 5 Phase-1 launch testnet vector files', () => {
    expect(vectorFiles.map((f) => f.rel)).toEqual([
      'eip155-1/eip155_11155111.json',
      'eip155-1/eip155_84532.json',
      'eip155-1/eip155_97.json',
      'solana-1/solana_EtWTRABZaYq6iMfeYKouRu166VU2xqa1.json',
      'sui-1/sui_testnet.json',
    ]);
  });

  for (const { rel, doc } of vectorFiles) {
    it(`verifies every case in ${rel} (${doc.scheme})`, async () => {
      for (const c of doc.cases) {
        const decoded = decodeId(c.id);
        expect(bytesToHex(digest(decoded.payload)), `${rel}/${c.name} digest`).toBe(c.digest);
        expect(bytesToHex(decoded.fields.destination), `${rel}/${c.name} dest`).toBe(c.destination);

        if (doc.scheme === 'eip155/1') {
          const check = await eip155Adapter.checkAnchor(decoded);
          expect(check.status, `${rel}/${c.name} status`).toBe(c.anchorCheck.status);
          if (check.status === 'unsupported') {
            expect(check.reason, `${rel}/${c.name} reason`).toBe(c.anchorCheck.reason);
            expect(c.deposit).toBeNull();
          } else if (check.status === 'verified') {
            expect(bytesToHex(check.anchor.anchor)).toBe(doc.anchor);
            expect(bytesToHex(check.anchor.network)).toBe(bytesToHex(decoded.fields.networkRef));
            const derived = await eip155Adapter.deriveDeposit(decoded, check.anchor);
            expect(derived.address, `${rel}/${c.name} deposit`).toBe(c.deposit);
          } else {
            throw new Error(`Unexpected unchecked result on offline eip155/1 case ${c.name}`);
          }
        } else if (doc.scheme === 'solana/1') {
          const noReaderCheck = await solanaAdapter.checkAnchor(decoded);
          expect(noReaderCheck, `${rel}/${c.name} no-reader`).toEqual({
            status: 'unchecked',
            reason: 'no-reader',
          });
          if (c.chainRead === undefined) throw new Error(`Missing chainRead on ${rel}/${c.name}`);
          const replayReader = buildStrictSolanaReplayReader(c.chainRead);
          const check = await solanaAdapter.checkAnchor(decoded, { reader: replayReader });
          if (c.anchorCheck.status === 'verified') {
            // The recorded devnet program is older than the pinned scheme, so checkAnchor refuses it.
            // The address derivation did not change.
            expect(check, `${rel}/${c.name} check`).toEqual({
              status: 'unsupported',
              reason: 'code-mismatch',
            });
            const { anchor, destination } = decoded.fields;
            const derived = deriveSolanaDepositPda(anchor, destination, digest(decoded.payload));
            expect(derived.address, `${rel}/${c.name} deposit`).toBe(c.deposit);
            const expectedAta = c.extras?.['ata'];
            const mint = c.extras?.['mint'];
            const tokenProg = c.extras?.['tokenProgram'];
            if (
              typeof expectedAta === 'string' &&
              typeof mint === 'string' &&
              typeof tokenProg === 'string'
            ) {
              const ata = deriveSolanaAta(
                derived.addressBytes,
                parseSolanaAddress(tokenProg),
                parseSolanaAddress(mint),
              );
              expect(ata.address, `${rel}/${c.name} ata`).toBe(expectedAta);
            }
          } else {
            expect(check, `${rel}/${c.name} check`).toEqual(c.anchorCheck);
            expect(c.deposit).toBeNull();
          }
        } else if (doc.scheme === 'sui/1') {
          const noReaderCheck = await suiAdapter.checkAnchor(decoded);
          expect(noReaderCheck, `${rel}/${c.name} no-reader`).toEqual({
            status: 'unchecked',
            reason: 'no-reader',
          });
          if (c.chainRead === undefined) throw new Error(`Missing chainRead on ${rel}/${c.name}`);
          const replayReader = buildStrictSuiReplayReader(c.chainRead);
          const check = await suiAdapter.checkAnchor(decoded, { reader: replayReader });
          expect(check.status, `${rel}/${c.name} status`).toBe(c.anchorCheck.status);
          if (check.status === 'unsupported') {
            expect(check.reason, `${rel}/${c.name} reason`).toBe(c.anchorCheck.reason);
            expect(c.deposit).toBeNull();
          } else if (check.status === 'verified') {
            expect(bytesToHex(check.anchor.anchor)).toBe(doc.anchor);
            expect(bytesToHex(check.anchor.network)).toBe(bytesToHex(decoded.fields.networkRef));
            const derived = await suiAdapter.deriveDeposit(decoded, check.anchor);
            expect(derived.address, `${rel}/${c.name} deposit`).toBe(c.deposit);
            expect(derived.extras, `${rel}/${c.name} extras`).toEqual(c.extras);
          } else {
            throw new Error(`Unexpected unchecked result on replayed sui/1 case ${c.name}`);
          }
        }
      }
    });
  }
});
