import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Transaction } from '@mysten/sui/transactions';
import { getCreate2Address, zeroHash, type Address, type Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateScheme } from './gen-schemes.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OTHER_COMMIT = '1'.repeat(40);
const IDL_COPY = 'src/solana/idl/zkpay.json';
const PROGRAM_COPY = 'test/solana/fixtures/zkpay.so';

type Constants = Record<string, unknown>;

const FAMILIES = {
  'eip155-1': { dir: 'evm', constants: 'EIP155_1_SCHEME' },
  'solana-1': { dir: 'solana', constants: 'SOLANA_1_SCHEME' },
  'sui-1': { dir: 'sui', constants: 'SUI_1_SCHEME' },
} as const;
type Scheme = keyof typeof FAMILIES;
const SCHEMES = Object.keys(FAMILIES) as Scheme[];

let contractsDir: string;
let workspaceRoot: string;

function git(...args: string[]): string {
  const identity = ['-c', 'user.name=test', '-c', 'user.email=test@example.test'];
  return execFileSync('git', ['-C', contractsDir, ...identity, ...args], {
    encoding: 'utf8',
  }).trim();
}

function sdkDir(root: string): string {
  return path.join(root, 'packages', 'chains');
}

function schemesDir(root: string, scheme: Scheme): string {
  return path.join(sdkDir(root), 'src', FAMILIES[scheme].dir, 'schemes');
}

async function readConstants(root: string, scheme: Scheme): Promise<Constants> {
  const file = path.join(schemesDir(root, scheme), `${scheme}.gen.ts`);
  const module = (await import(file)) as Record<string, Constants>;
  return module[FAMILIES[scheme].constants] ?? {};
}

async function readFactoryInitcode(root: string): Promise<Hex> {
  const file = path.join(schemesDir(root, 'eip155-1'), 'eip155-1.initcode.gen.ts');
  return ((await import(file)) as { EIP155_1_FACTORY_INITCODE: Hex }).EIP155_1_FACTORY_INITCODE;
}

async function readPublishKind(root: string): Promise<string> {
  const file = path.join(schemesDir(root, 'sui-1'), 'sui-1.publish.gen.ts');
  return ((await import(file)) as { SUI_1_PUBLISH_KIND_BASE64: string }).SUI_1_PUBLISH_KIND_BASE64;
}

function writeContractsFile(relativePath: string, content: string | Uint8Array): void {
  const file = path.join(contractsDir, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function commitAndPin(): string {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'artifacts');
  const commit = git('rev-parse', 'HEAD');
  writeLock(Object.fromEntries(SCHEMES.map((scheme) => [scheme, { commit }])));
  return commit;
}

function writeLock(lock: Readonly<Record<string, { readonly commit: string }>>): void {
  const dir = sdkDir(workspaceRoot);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'schemes.lock'), JSON.stringify(lock));
}

function editBuildJson(scheme: Scheme, changes: Constants): void {
  const relativePath = `artifacts/${scheme}/build.json`;
  const current = JSON.parse(
    fs.readFileSync(path.join(contractsDir, relativePath), 'utf8'),
  ) as Constants;
  writeContractsFile(relativePath, JSON.stringify({ ...current, ...changes }));
  commitAndPin();
}

function generate(scheme: Scheme): void {
  generateScheme({ scheme, contractsDir, workspaceRoot });
}

async function writeEvmArtifacts(): Promise<void> {
  const evm = await readConstants(REPO_ROOT, 'eip155-1');
  const factory = getCreate2Address({
    from: evm['nickProxy'] as Address,
    salt: evm['saltFactory'] as Hex,
    bytecodeHash: evm['factoryInitcodeHash'] as Hex,
  });
  const build = {
    status: evm['status'],
    treasury: evm['treasury'],
    nickProxy: evm['nickProxy'],
    saltFactory: evm['saltFactory'],
    factory,
    implementation: getCreate2Address({
      from: factory,
      salt: zeroHash,
      bytecodeHash: evm['implementationInitcodeHash'] as Hex,
    }),
    factoryInitcodeHash: evm['factoryInitcodeHash'],
    implementationInitcodeHash: evm['implementationInitcodeHash'],
    depositCreationPrefix: evm['depositCreationPrefix'],
    depositRuntimeHead: evm['runtimeHead'],
    depositRuntimeMid: evm['runtimeMid'],
  };
  writeContractsFile('artifacts/eip155-1/build.json', JSON.stringify(build));
  writeContractsFile(
    'artifacts/eip155-1/initcode.json',
    JSON.stringify({ factory: await readFactoryInitcode(REPO_ROOT) }),
  );
}

async function writeSolanaArtifacts(): Promise<void> {
  const { status, treasury, programHash, elfLength } = await readConstants(REPO_ROOT, 'solana-1');
  const committed = sdkDir(REPO_ROOT);
  writeContractsFile(
    'artifacts/solana-1/build.json',
    JSON.stringify({ status, treasury, programHash, elfLength }),
  );
  writeContractsFile(
    'artifacts/solana-1/idl.json',
    fs.readFileSync(path.join(committed, IDL_COPY)),
  );
  writeContractsFile(
    'artifacts/solana-1/zkpay.so',
    fs.readFileSync(path.join(committed, PROGRAM_COPY)),
  );
}

async function writeSuiArtifacts(): Promise<void> {
  const sui = await readConstants(REPO_ROOT, 'sui-1');
  const digest = Buffer.from((sui['packageDigestHex'] as string).slice(2), 'hex');
  const [command] = Transaction.fromKind(await readPublishKind(REPO_ROOT)).getData().commands;
  writeContractsFile(
    'artifacts/sui-1/build.json',
    JSON.stringify({ status: sui['status'] }),
  );
  writeContractsFile(
    'artifacts/sui-1/modules.json',
    JSON.stringify({ ...command?.Publish, digest: [...digest] }),
  );
  const rev = sui['frameworkRev'] as string;
  writeContractsFile(
    'sui/Move.lock',
    `source = { rev = "${rev}" }\nsource = { rev = "${rev}" }\n`,
  );
}

function artifactChecksums(scheme: Scheme): Record<string, string> {
  const dir = path.join(contractsDir, 'artifacts', scheme);
  return Object.fromEntries(
    fs.readdirSync(dir).map((name) => [
      name,
      crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(dir, name)))
        .digest('hex'),
    ]),
  );
}

describe('generateScheme', () => {
  let commit: string;

  beforeEach(async () => {
    contractsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-contracts-'));
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-sdk-'));
    git('init', '-q');
    await writeEvmArtifacts();
    await writeSolanaArtifacts();
    await writeSuiArtifacts();
    commit = commitAndPin();
  });

  afterEach(() => {
    fs.rmSync(contractsDir, { recursive: true, force: true });
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  describe.each(SCHEMES)('%s', (scheme) => {
    it('writes the committed constants, with the pinned commit and the checksum of every artifact', async () => {
      generate(scheme);

      expect(await readConstants(workspaceRoot, scheme)).toEqual({
        ...(await readConstants(REPO_ROOT, scheme)),
        contractsCommit: commit,
        sources: artifactChecksums(scheme),
      });
    });

    it('fails when the contracts checkout is not the commit in schemes.lock', () => {
      writeLock({ [scheme]: { commit: OTHER_COMMIT } });

      expect(() => {
        generate(scheme);
      }).toThrow(`contracts is at ${commit}, but ${scheme} is pinned to ${OTHER_COMMIT}`);
    });

    it('fails when an artifact has uncommitted changes', () => {
      fs.appendFileSync(path.join(contractsDir, 'artifacts', scheme, 'build.json'), '\n');

      expect(() => {
        generate(scheme);
      }).toThrow('uncommitted changes');
    });

    it.each(['final', undefined])('fails when the status is %s', (status) => {
      editBuildJson(scheme, { status });

      expect(() => {
        generate(scheme);
      }).toThrow('status must be draft or frozen');
    });
  });

  it.each(['eip155-1', 'solana-1'] as const)('fails when the build.json of %s has no treasury', (scheme) => {
    editBuildJson(scheme, { treasury: undefined });

    expect(() => {
      generate(scheme);
    }).toThrow(`artifacts/${scheme}/build.json has no "treasury"`);
  });

  it('writes the EVM factory initcode to its own module', async () => {
    generate('eip155-1');

    expect(await readFactoryInitcode(workspaceRoot)).toBe(await readFactoryInitcode(REPO_ROOT));
  });

  it.each([
    ['treasury', '0x000000000000000000000000000000000000dEaD'],
    ['saltFactory', zeroHash],
    ['nickProxy', '0x000000000000000000000000000000000000dEaD'],
    ['factoryInitcodeHash', zeroHash],
    ['factory', '0x000000000000000000000000000000000000dEaD'],
    ['implementationInitcodeHash', zeroHash],
    ['implementation', '0x000000000000000000000000000000000000dEaD'],
  ])('fails when the EVM %s does not follow from the factory initcode', (field, value) => {
    editBuildJson('eip155-1', { [field]: value });

    expect(() => {
      generate('eip155-1');
    }).toThrow('artifacts/eip155-1/build.json');
  });

  it('writes the Sui publish to its own module', async () => {
    generate('sui-1');

    expect(await readPublishKind(workspaceRoot)).toBe(await readPublishKind(REPO_ROOT));
  });

  it('copies the Solana IDL and program next to the SDK tests', () => {
    generate('solana-1');

    const dir = sdkDir(workspaceRoot);
    const committed = sdkDir(REPO_ROOT);
    for (const copy of [IDL_COPY, PROGRAM_COPY]) {
      expect(fs.readFileSync(path.join(dir, copy))).toEqual(
        fs.readFileSync(path.join(committed, copy)),
      );
    }
  });

  it.each([
    ['programHash', '0'.repeat(64)],
    ['elfLength', 1],
  ])('fails when the Solana %s does not describe zkpay.so', (field, value) => {
    editBuildJson('solana-1', { [field]: value });

    expect(() => {
      generate('solana-1');
    }).toThrow(`artifacts/solana-1/build.json ${field}`);
  });

  it('fails when Move.lock pins two Sui framework revisions', () => {
    writeContractsFile(
      'sui/Move.lock',
      `source = { rev = "${'a'.repeat(40)}" }\nsource = { rev = "${'b'.repeat(40)}" }\n`,
    );
    commitAndPin();

    expect(() => {
      generate('sui-1');
    }).toThrow('exactly one Sui framework revision');
  });
});
