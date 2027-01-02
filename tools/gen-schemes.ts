import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions';
import {
  getCreate2Address,
  keccak256,
  padHex,
  sliceHex,
  stringToHex,
  zeroHash,
  type Address,
  type Hex,
} from 'viem';

const NICK_PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const SALT_FACTORY = keccak256(stringToHex('zkpay/eip155/1/factory'));
const ELF_FLAGS_OFFSET = 48;
const SBPF_V3_FLAGS = 3;
const TRANSACTION_DATA_V1 = Uint8Array.of(0);

interface GenerateOptions {
  readonly scheme: string;
  readonly contractsDir: string;
  readonly workspaceRoot: string;
}

interface BuildJson {
  readonly status: 'draft' | 'frozen';
}

interface EvmBuildJson extends BuildJson {
  readonly treasury: Address;
  readonly nickProxy: Address;
  readonly saltFactory: Hex;
  readonly factory: Address;
  readonly implementation: Address;
  readonly factoryInitcodeHash: Hex;
  readonly implementationInitcodeHash: Hex;
  readonly depositCreationPrefix: Hex;
  readonly depositRuntimeHead: Hex;
  readonly depositRuntimeMid: Hex;
}

interface SolanaBuildJson extends BuildJson {
  readonly treasury: string;
  readonly programHash: string;
  readonly elfLength: number;
}

interface SuiModulesDump {
  readonly modules: string[];
  readonly dependencies: string[];
  readonly digest: readonly number[];
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function git(contractsDir: string, ...args: string[]): string {
  return execFileSync('git', ['-C', contractsDir, ...args], { encoding: 'utf8' }).trim();
}

class PinnedArtifacts {
  readonly familyDir: string;
  readonly #packageDir: string;
  readonly commit: string;
  readonly #slug: string;
  readonly #artifactDir: string;

  constructor({ contractsDir, workspaceRoot }: GenerateOptions, slug: string, family: string) {
    this.#packageDir = path.join(workspaceRoot, 'packages', 'chains');
    this.familyDir = path.join(this.#packageDir, 'src', family);
    this.commit = this.#readPinnedCommit(slug);
    this.#slug = slug;
    this.#artifactDir = path.join(contractsDir, 'artifacts', slug);

    const head = git(contractsDir, 'rev-parse', 'HEAD');
    if (head !== this.commit) {
      throw new Error(
        `contracts is at ${head}, but ${slug} is pinned to ${this.commit} in schemes.lock`,
      );
    }
    const changes = git(contractsDir, 'status', '--porcelain');
    if (changes !== '') {
      throw new Error(`contracts has uncommitted changes:\n${changes}`);
    }
  }

  read(name: string): Buffer {
    return fs.readFileSync(path.join(this.#artifactDir, name));
  }

  readJson(name: string): unknown {
    return JSON.parse(this.read(name).toString('utf8'));
  }

  readBuild(familyFields: readonly string[]): unknown {
    const build = this.readJson('build.json') as Record<string, unknown>;
    const missing = familyFields.find((f) => build[f] === undefined);
    if (missing !== undefined) {
      throw new Error(`artifacts/${this.#slug}/build.json has no "${missing}"`);
    }
    if (build['status'] !== 'draft' && build['status'] !== 'frozen') {
      throw new Error(`artifacts/${this.#slug}/build.json status must be draft or frozen`);
    }
    return build;
  }

  assertBuildField(field: string, recorded: unknown, computed: unknown): void {
    if (recorded !== computed) {
      throw new Error(
        `artifacts/${this.#slug}/build.json ${field} is ${String(recorded)}, but the artifacts give ${String(computed)}`,
      );
    }
  }

  sources(): Record<string, string> {
    const names = fs.readdirSync(this.#artifactDir).sort();
    return Object.fromEntries(names.map((name) => [name, sha256Hex(this.read(name))]));
  }

  writeModule(fileName: string, lines: readonly string[]): void {
    const schemesDir = path.join(this.familyDir, 'schemes');
    fs.mkdirSync(schemesDir, { recursive: true });
    fs.writeFileSync(path.join(schemesDir, fileName), `${lines.join('\n')}\n`, 'utf8');
  }

  copyTo(name: string, relativeTarget: string): void {
    const target = path.join(this.#packageDir, relativeTarget);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, this.read(name));
  }

  #readPinnedCommit(slug: string): string {
    const lockPath = path.join(this.#packageDir, 'schemes.lock');
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<
      Record<string, { readonly commit: string }>
    >;
    const entry = lock[slug];
    if (entry === undefined) {
      throw new Error(`Missing "${slug}" entry in ${lockPath}`);
    }
    return entry.commit;
  }
}

function assertEvmAddressesFollowFromInitcode(
  artifacts: PinnedArtifacts,
  build: EvmBuildJson,
  factoryInitcode: Hex,
): void {
  const factoryInitcodeHash = keccak256(factoryInitcode);
  const factory = getCreate2Address({
    from: NICK_PROXY,
    salt: SALT_FACTORY,
    bytecodeHash: factoryInitcodeHash,
  });
  const implementation = getCreate2Address({
    from: factory,
    salt: zeroHash,
    bytecodeHash: build.implementationInitcodeHash,
  });
  artifacts.assertBuildField('nickProxy', build.nickProxy, NICK_PROXY);
  artifacts.assertBuildField('saltFactory', build.saltFactory, SALT_FACTORY);
  artifacts.assertBuildField(
    'treasury',
    padHex(build.treasury, { size: 32 }).toLowerCase(),
    sliceHex(factoryInitcode, -32),
  );
  artifacts.assertBuildField('factoryInitcodeHash', build.factoryInitcodeHash, factoryInitcodeHash);
  artifacts.assertBuildField('factory', build.factory, factory);
  artifacts.assertBuildField('implementation', build.implementation, implementation);
}

function generateEip155v1(options: GenerateOptions): void {
  const artifacts = new PinnedArtifacts(options, 'eip155-1', 'evm');
  const build = artifacts.readBuild([
    'treasury',
    'nickProxy',
    'saltFactory',
    'factory',
    'implementation',
    'factoryInitcodeHash',
    'implementationInitcodeHash',
    'depositCreationPrefix',
    'depositRuntimeHead',
    'depositRuntimeMid',
  ]) as EvmBuildJson;
  const { factory: factoryInitcode } = artifacts.readJson('initcode.json') as { factory: Hex };
  assertEvmAddressesFollowFromInitcode(artifacts, build, factoryInitcode);

  artifacts.writeModule('eip155-1.gen.ts', [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme eip155-1. Do not edit by hand.',
    `// Contracts commit: ${artifacts.commit}`,
    '// The contract bytes stay under the BUSL-1.1 license of zkpaycc/contracts.',
    '',
    'export const EIP155_1_SCHEME = Object.freeze({',
    `  status: ${JSON.stringify(build.status)} as 'draft' | 'frozen',`,
    `  contractsCommit: ${JSON.stringify(artifacts.commit)},`,
    `  sources: Object.freeze(${JSON.stringify(artifacts.sources(), null, 2)}),`,
    `  treasury: ${JSON.stringify(build.treasury)},`,
    `  nickProxy: ${JSON.stringify(build.nickProxy)},`,
    `  saltFactory: ${JSON.stringify(build.saltFactory)},`,
    `  factoryInitcodeHash: ${JSON.stringify(build.factoryInitcodeHash)},`,
    `  implementationInitcodeHash: ${JSON.stringify(build.implementationInitcodeHash)},`,
    `  depositCreationPrefix: ${JSON.stringify(build.depositCreationPrefix)},`,
    `  runtimeHead: ${JSON.stringify(build.depositRuntimeHead)},`,
    `  runtimeMid: ${JSON.stringify(build.depositRuntimeMid)},`,
    '} as const);',
  ]);

  artifacts.writeModule('eip155-1.initcode.gen.ts', [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme eip155-1. Imported ONLY by src/evm/sweep.ts.',
    `// Contracts commit: ${artifacts.commit}`,
    '// The contract bytes stay under the BUSL-1.1 license of zkpaycc/contracts.',
    '',
    `export const EIP155_1_FACTORY_INITCODE = ${JSON.stringify(factoryInitcode)} as const;`,
  ]);

  console.log(`OK: generated eip155-1 (status=${build.status}, factory=${build.factory})`);
}

function readSuiFrameworkRev(contractsDir: string): string {
  const moveLock = fs.readFileSync(path.join(contractsDir, 'sui', 'Move.lock'), 'utf8');
  const [rev, ...others] = new Set(
    [...moveLock.matchAll(/\brev = "([0-9a-f]{40})"/g)].map((match) => match[1]),
  );
  if (rev === undefined || others.length > 0) {
    throw new Error('sui/Move.lock must pin exactly one Sui framework revision');
  }
  return rev;
}

/** What `buildImmutablePublishTx` sends, as the BCS of a `TransactionKind`. */
function encodeImmutablePublish({ modules, dependencies }: SuiModulesDump): Uint8Array {
  const transaction = new Transaction();
  const upgradeCap = transaction.publish({ modules, dependencies });
  transaction.moveCall({ target: '0x2::package::make_immutable', arguments: [upgradeCap] });
  return TransactionDataBuilder.restore(transaction.getData()).build({ onlyTransactionKind: true });
}

function generateSuiV1(options: GenerateOptions): void {
  const artifacts = new PinnedArtifacts(options, 'sui-1', 'sui');
  const build = artifacts.readBuild([]) as BuildJson;
  const dump = artifacts.readJson('modules.json') as SuiModulesDump;
  if (dump.modules.length === 0 || dump.digest.length !== 32) {
    throw new Error('Invalid sui-1 modules.json: expected non-empty modules and 32-byte digest');
  }
  const digestHex = `0x${Buffer.from(dump.digest).toString('hex')}`;
  const publishKind = encodeImmutablePublish(dump);
  const publishStart = Buffer.concat([TRANSACTION_DATA_V1, publishKind]);

  artifacts.writeModule('sui-1.gen.ts', [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme sui-1. Do not edit by hand.',
    `// Contracts commit: ${artifacts.commit}`,
    '// The contract bytes stay under the BUSL-1.1 license of zkpaycc/contracts.',
    '',
    'export const SUI_1_SCHEME = Object.freeze({',
    `  status: ${JSON.stringify(build.status)} as 'draft' | 'frozen',`,
    `  contractsCommit: ${JSON.stringify(artifacts.commit)},`,
    `  sources: Object.freeze(${JSON.stringify(artifacts.sources(), null, 2)}),`,
    `  frameworkRev: ${JSON.stringify(readSuiFrameworkRev(options.contractsDir))},`,
    `  packageDigestHex: ${JSON.stringify(digestHex)},`,
    `  publishStartLength: ${String(publishStart.length)},`,
    `  publishStartHash: ${JSON.stringify(keccak256(publishStart))},`,
    `  registryModule: 'deposit',`,
    `  registryStruct: 'Registry',`,
    `  rootStruct: 'Root',`,
    `  accumulatorRootObjectId: '0x0000000000000000000000000000000000000000000000000000000000000acc',`,
    '} as const);',
  ]);

  artifacts.writeModule('sui-1.publish.gen.ts', [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme sui-1. Imported ONLY by src/sui/deploy.ts.',
    `// Contracts commit: ${artifacts.commit}`,
    '// The contract bytes stay under the BUSL-1.1 license of zkpaycc/contracts.',
    '',
    `export const SUI_1_PUBLISH_KIND_BASE64 = ${JSON.stringify(Buffer.from(publishKind).toString('base64'))};`,
  ]);

  console.log(`OK: generated sui-1 (status=${build.status}, digest=${digestHex})`);
}

function assertSbpfV3Elf(elf: Buffer): void {
  if (elf.length < 64 || elf.toString('latin1', 0, 4) !== '\x7fELF') {
    throw new Error('Invalid ELF header in artifacts/solana-1/zkpay.so');
  }
  const flags = elf.readUInt32LE(ELF_FLAGS_OFFSET);
  if (flags !== SBPF_V3_FLAGS) {
    throw new Error(`Expected SBPF v3 (e_flags == 3) in zkpay.so, got ${String(flags)}`);
  }
}

function strippedLength(elf: Buffer): number {
  return elf.findLastIndex((byte) => byte !== 0) + 1;
}

function generateSolanaV1(options: GenerateOptions): void {
  const artifacts = new PinnedArtifacts(options, 'solana-1', 'solana');
  const build = artifacts.readBuild(['treasury', 'programHash', 'elfLength']) as SolanaBuildJson;
  const elf = artifacts.read('zkpay.so');
  assertSbpfV3Elf(elf);
  const programHash = sha256Hex(elf.subarray(0, strippedLength(elf)));
  artifacts.assertBuildField('programHash', build.programHash, programHash);
  artifacts.assertBuildField('elfLength', build.elfLength, elf.length);

  artifacts.copyTo('idl.json', path.join('src', 'solana', 'idl', 'zkpay.json'));
  artifacts.copyTo('zkpay.so', path.join('test', 'solana', 'fixtures', 'zkpay.so'));
  artifacts.writeModule('solana-1.gen.ts', [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme solana-1. Do not edit by hand.',
    `// Contracts commit: ${artifacts.commit}`,
    '// The hashes are of a program under the BUSL-1.1 license of zkpaycc/contracts.',
    '',
    'export const SOLANA_1_SCHEME = Object.freeze({',
    `  status: ${JSON.stringify(build.status)} as 'draft' | 'frozen',`,
    `  contractsCommit: ${JSON.stringify(artifacts.commit)},`,
    `  sources: Object.freeze(${JSON.stringify(artifacts.sources(), null, 2)}),`,
    `  treasury: ${JSON.stringify(build.treasury)},`,
    `  programHash: ${JSON.stringify(programHash)},`,
    `  elfLength: ${String(elf.length)},`,
    `  elfSha256: ${JSON.stringify(sha256Hex(elf))},`,
    `  sbpfVersion: "v3",`,
    '} as const);',
  ]);

  console.log(`OK: generated solana-1 (status=${build.status}, programHash=${programHash})`);
}

export function generateScheme(options: GenerateOptions): void {
  switch (options.scheme) {
    case 'eip155-1':
      generateEip155v1(options);
      return;
    case 'solana-1':
      generateSolanaV1(options);
      return;
    case 'sui-1':
      generateSuiV1(options);
      return;
    default:
      throw new Error(`Unsupported scheme: "${options.scheme}"`);
  }
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === currentFile) {
  const { values } = parseArgs({
    options: { scheme: { type: 'string' }, contracts: { type: 'string' } },
  });
  if (values.scheme === undefined || values.contracts === undefined) {
    throw new Error(
      'Usage: node tools/gen-schemes.ts --scheme <eip155-1|solana-1|sui-1> --contracts <path-to-contracts>',
    );
  }
  generateScheme({
    scheme: values.scheme,
    contractsDir: path.resolve(values.contracts),
    workspaceRoot: path.resolve(path.dirname(currentFile), '..'),
  });
}
