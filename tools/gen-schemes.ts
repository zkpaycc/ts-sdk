import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { keccak256 } from 'viem';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(THIS_DIR, '..');

const NICK_PROXY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const ANVIL_DEV_TREASURY = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const DEPOSIT_CREATION_PREFIX = '0x61004780600c6000396000f3';
const SALT_FACTORY_PREIMAGE = 'zkpay/eip155/1/factory';

interface BuildJson {
  readonly status?: string;
  readonly toolchain?: {
    readonly compiler?: string;
    readonly version?: string;
    readonly evm_version?: string;
    readonly optimizer?: boolean;
    readonly optimizer_runs?: number;
    readonly fee_gas?: number;
    readonly fee_overhead?: number;
    readonly predicted_factory?: string;
    readonly predicted_implementation?: string;
  };
}

interface SuiBuildJson {
  readonly status?: string;
  readonly toolchain?: {
    readonly move_edition?: string;
    readonly sui_cli?: string;
    readonly framework_rev?: string;
    readonly treasury?: string;
    readonly package_digest_hex?: string;
  };
}

interface SuiModulesDump {
  readonly modules: readonly string[];
  readonly dependencies: readonly string[];
  readonly digest: readonly number[];
}

interface SolanaBuildJson {
  readonly status?: string;
  readonly toolchain?: {
    readonly agave?: string;
    readonly solana_verify?: string;
    readonly sbpf_version?: string;
    readonly elf_e_flags?: number;
    readonly elf_byte_length?: number;
    readonly elf_stripped_length?: number;
    readonly program_hash?: string;
    readonly treasury?: string;
  };
}

interface SchemesLock {
  readonly [scheme: string]: {
    readonly commit: string;
    readonly initcode?: 'creation-code' | 'complete';
  };
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: "${hex.slice(0, 32)}..."`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function keccakBytes(bytes: Uint8Array): Uint8Array {
  return hexToBytes(keccak256(bytes));
}

function toEip55(bytes20: Uint8Array): string {
  const lower = Array.from(bytes20, (b) => b.toString(16).padStart(2, '0')).join('');
  const hashHex = keccak256(new TextEncoder().encode(lower)).slice(2);
  let out = '0x';
  for (let i = 0; i < 40; i += 1) {
    const ch = lower[i] ?? '';
    const nibble = Number.parseInt(hashHex[i] ?? '0', 16);
    out += nibble >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

function create2Address(deployer20: Uint8Array, salt32: Uint8Array, initcodeHash32: Uint8Array): Uint8Array {
  const preimage = new Uint8Array(1 + 20 + 32 + 32);
  preimage[0] = 0xff;
  preimage.set(deployer20, 1);
  preimage.set(salt32, 21);
  preimage.set(initcodeHash32, 53);
  return keccakBytes(preimage).slice(12);
}

function abiEncodeAddress(addr20: Uint8Array): Uint8Array {
  const word = new Uint8Array(32);
  word.set(addr20, 12);
  return word;
}

function verifySha256Sums(artifactDir: string): Record<string, string> {
  const sumsPath = path.join(artifactDir, 'SHA256SUMS');
  if (!fs.existsSync(sumsPath)) {
    throw new Error(`Missing SHA256SUMS at ${sumsPath}`);
  }
  const lines = fs
    .readFileSync(sumsPath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const sources: Record<string, string> = {};
  for (const line of lines) {
    const match = /^([0-9a-f]{64})\s+(.+)$/.exec(line);
    if (match === null || match[1] === undefined || match[2] === undefined) {
      throw new Error(`Malformed SHA256SUMS line: "${line}"`);
    }
    const expected = match[1];
    const file = match[2];
    const abs = path.join(artifactDir, file);
    if (!fs.existsSync(abs)) {
      throw new Error(`Artifact listed in SHA256SUMS is missing: ${abs}`);
    }
    const actual = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    if (actual !== expected) {
      throw new Error(`SHA256SUMS mismatch for ${file}: expected ${expected}, got ${actual}`);
    }
    sources[file] = expected;
  }
  return sources;
}

function generateEip155v1(contractsDir: string): void {
  const artifactDir = path.join(contractsDir, 'artifacts', 'eip155-1');
  const sources = verifySha256Sums(artifactDir);

  const lockPath = path.join(WORKSPACE_ROOT, 'packages', 'family-evm', 'schemes.lock');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as SchemesLock;
  const entry = lock['eip155-1'];
  if (entry === undefined) {
    throw new Error(`Missing "eip155-1" entry in ${lockPath}`);
  }

  const gitRes = spawnSync('git', ['-C', contractsDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const contractsCommit =
    gitRes.status === 0 && /^[0-9a-f]{40}$/.test(gitRes.stdout.trim())
      ? gitRes.stdout.trim()
      : entry.commit;

  const buildJsonRaw = fs.readFileSync(path.join(artifactDir, 'build.json'), 'utf8');
  const buildJson = JSON.parse(buildJsonRaw) as BuildJson;
  const buildJsonSha = crypto.createHash('sha256').update(buildJsonRaw, 'utf8').digest('hex');
  sources['build.json'] = buildJsonSha;

  const depositRuntimeRaw = fs.readFileSync(path.join(artifactDir, 'deposit.runtime'), 'utf8');
  if (!/^[0-9a-f]{102}$/.test(depositRuntimeRaw)) {
    throw new Error(
      `deposit.runtime must be exactly 102 lowercase hex chars with no newline (got length ${String(depositRuntimeRaw.length)})`,
    );
  }
  const depositRuntime = hexToBytes(depositRuntimeRaw);
  for (let i = 0x10; i < 0x24; i += 1) {
    if (depositRuntime[i] !== 0) {
      throw new Error(`deposit.runtime hole at offset 0x${i.toString(16)} is non-zero`);
    }
  }
  const runtimeHead = bytesToHex(depositRuntime.slice(0x00, 0x10));
  const runtimeMid = bytesToHex(depositRuntime.slice(0x24, 0x33));

  const factoryRaw = fs.readFileSync(path.join(artifactDir, 'factory.initcode'), 'utf8');
  const implRaw = fs.readFileSync(path.join(artifactDir, 'implementation.initcode'), 'utf8');
  if (!/^[0-9a-f]+$/.test(factoryRaw) || !/^[0-9a-f]+$/.test(implRaw)) {
    throw new Error('factory.initcode and implementation.initcode must be lowercase hex with no newline');
  }

  const saltFactory = keccakBytes(new TextEncoder().encode(SALT_FACTORY_PREIMAGE));
  const nickBytes = hexToBytes(NICK_PROXY);

  let factoryInitcode: Uint8Array;
  let implInitcode: Uint8Array;
  let treasuryBytes: Uint8Array;
  let factoryBytes: Uint8Array;

  if (entry.initcode === 'complete') {
    factoryInitcode = hexToBytes(factoryRaw);
    implInitcode = hexToBytes(implRaw);

    const trailingTreasuryWord = factoryInitcode.slice(-32);
    for (let i = 0; i < 12; i += 1) {
      if (trailingTreasuryWord[i] !== 0) {
        throw new Error('Last 32 bytes of complete factory.initcode are not abi.encode(address)');
      }
    }
    treasuryBytes = trailingTreasuryWord.slice(12);
    factoryBytes = create2Address(nickBytes, saltFactory, keccakBytes(factoryInitcode));

    const expectedImplArgs = new Uint8Array(64);
    expectedImplArgs.set(abiEncodeAddress(treasuryBytes), 0);
    expectedImplArgs.set(abiEncodeAddress(factoryBytes), 32);
    const actualImplArgs = implInitcode.slice(-64);
    if (bytesToHex(actualImplArgs) !== bytesToHex(expectedImplArgs)) {
      throw new Error(
        `Last 64 bytes of complete implementation.initcode do not equal abi.encode(treasury, factory)`,
      );
    }
  } else {
    treasuryBytes = hexToBytes(ANVIL_DEV_TREASURY);
    const factoryCreation = hexToBytes(factoryRaw);
    factoryInitcode = new Uint8Array(factoryCreation.length + 32);
    factoryInitcode.set(factoryCreation, 0);
    factoryInitcode.set(abiEncodeAddress(treasuryBytes), factoryCreation.length);

    factoryBytes = create2Address(nickBytes, saltFactory, keccakBytes(factoryInitcode));

    const implCreation = hexToBytes(implRaw);
    implInitcode = new Uint8Array(implCreation.length + 64);
    implInitcode.set(implCreation, 0);
    implInitcode.set(abiEncodeAddress(treasuryBytes), implCreation.length);
    implInitcode.set(abiEncodeAddress(factoryBytes), implCreation.length + 32);
  }

  const factoryInitcodeHash = keccakBytes(factoryInitcode);
  const implInitcodeHash = keccakBytes(implInitcode);
  const implBytes = create2Address(factoryBytes, new Uint8Array(32), implInitcodeHash);

  const predictedFactory = buildJson.toolchain?.predicted_factory;
  if (
    entry.initcode === 'complete' &&
    predictedFactory !== undefined &&
    toEip55(factoryBytes) !== predictedFactory
  ) {
    throw new Error(
      `Computed factory ${toEip55(factoryBytes)} !== build.json predicted_factory ${predictedFactory}`,
    );
  }
  const predictedImpl = buildJson.toolchain?.predicted_implementation;
  if (
    entry.initcode === 'complete' &&
    predictedImpl !== undefined &&
    toEip55(implBytes) !== predictedImpl
  ) {
    throw new Error(
      `Computed implementation ${toEip55(implBytes)} !== build.json predicted_implementation ${predictedImpl}`,
    );
  }

  const status: 'draft' | 'frozen' =
    entry.initcode === 'complete' && buildJson.status === 'frozen' ? 'frozen' : 'draft';

  const feeGas = buildJson.toolchain?.fee_gas;
  const feeOverhead = buildJson.toolchain?.fee_overhead;
  if (entry.initcode === 'complete' && (feeGas === undefined || feeOverhead === undefined)) {
    throw new Error(
      'build.json toolchain.fee_gas and toolchain.fee_overhead are required for complete eip155-1 artifacts',
    );
  }
  const resolvedFeeGas = feeGas ?? 153_000;
  const resolvedFeeOverhead = feeOverhead ?? 23_000;

  const schemesDir = path.join(WORKSPACE_ROOT, 'packages', 'family-evm', 'src', 'schemes');
  fs.mkdirSync(schemesDir, { recursive: true });

  const sortedSources = Object.fromEntries(
    Object.entries(sources).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const compilerLine = `${buildJson.toolchain?.compiler ?? 'solc'} ${buildJson.toolchain?.version ?? 'unknown'} (${buildJson.toolchain?.evm_version ?? 'paris'}, optimizer=${String(buildJson.toolchain?.optimizer ?? true)}/${String(buildJson.toolchain?.optimizer_runs ?? 200)})`;

  const rootGen = [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme eip155-1. Do not edit by hand.',
    `// Contracts commit: ${contractsCommit}`,
    `// Compiler: ${compilerLine}`,
    '// License note (D-148): embedded contract bytes stay under the zkpaycc/contracts BUSL-1.1 license.',
    '',
    'export const EIP155_1_SCHEME = Object.freeze({',
    `  status: ${JSON.stringify(status)} as 'draft' | 'frozen',`,
    `  contractsCommit: ${JSON.stringify(contractsCommit)},`,
    `  sources: Object.freeze(${JSON.stringify(sortedSources, null, 2)}),`,
    `  treasury: ${JSON.stringify(toEip55(treasuryBytes))},`,
    `  nickProxy: ${JSON.stringify(NICK_PROXY)},`,
    `  saltFactory: ${JSON.stringify(bytesToHex(saltFactory))},`,
    `  factoryInitcodeHash: ${JSON.stringify(bytesToHex(factoryInitcodeHash))},`,
    `  implementationInitcodeHash: ${JSON.stringify(bytesToHex(implInitcodeHash))},`,
    `  feeGas: ${String(resolvedFeeGas)},`,
    `  feeOverhead: ${String(resolvedFeeOverhead)},`,
    `  depositCreationPrefix: ${JSON.stringify(DEPOSIT_CREATION_PREFIX)},`,
    `  runtimeHead: ${JSON.stringify(runtimeHead)},`,
    `  runtimeMid: ${JSON.stringify(runtimeMid)},`,
    '} as const);',
    '',
  ].join('\n');

  const initcodeGen = [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme eip155-1. Imported ONLY by src/sweep.ts.',
    `// Contracts commit: ${contractsCommit}`,
    '// License note (D-148): embedded contract initcode stays under the zkpaycc/contracts BUSL-1.1 license.',
    '',
    `export const EIP155_1_CONTRACTS_COMMIT = ${JSON.stringify(contractsCommit)} as const;`,
    `export const EIP155_1_FACTORY_INITCODE = ${JSON.stringify(bytesToHex(factoryInitcode))} as const;`,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(schemesDir, 'eip155-1.gen.ts'), rootGen, 'utf8');
  fs.writeFileSync(path.join(schemesDir, 'eip155-1.initcode.gen.ts'), initcodeGen, 'utf8');

  console.log(
    `OK: generated eip155-1 scheme files (status=${status}, factory=${toEip55(factoryBytes)}, impl=${toEip55(implBytes)}, factoryInitcode=${String(factoryInitcode.length)}B)`,
  );
}

function generateSuiV1(contractsDir: string): void {
  const artifactDir = path.join(contractsDir, 'artifacts', 'sui-1');
  const sources = verifySha256Sums(artifactDir);

  const lockPath = path.join(WORKSPACE_ROOT, 'packages', 'family-sui', 'schemes.lock');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as SchemesLock;
  const entry = lock['sui-1'];
  if (entry === undefined) {
    throw new Error(`Missing "sui-1" entry in ${lockPath}`);
  }

  const gitRes = spawnSync('git', ['-C', contractsDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const contractsCommit =
    gitRes.status === 0 && /^[0-9a-f]{40}$/.test(gitRes.stdout.trim())
      ? gitRes.stdout.trim()
      : entry.commit;

  const buildJsonRaw = fs.readFileSync(path.join(artifactDir, 'build.json'), 'utf8');
  const buildJson = JSON.parse(buildJsonRaw) as SuiBuildJson;
  sources['build.json'] = crypto.createHash('sha256').update(buildJsonRaw, 'utf8').digest('hex');

  const dump = JSON.parse(
    fs.readFileSync(path.join(artifactDir, 'modules.json'), 'utf8'),
  ) as SuiModulesDump;
  if (dump.modules.length === 0 || dump.digest.length !== 32) {
    throw new Error('Invalid sui-1 modules.json: expected non-empty modules and 32-byte digest');
  }

  const digestHex = `0x${dump.digest.map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  if (
    buildJson.toolchain?.package_digest_hex !== undefined &&
    buildJson.toolchain.package_digest_hex.toLowerCase() !== digestHex.toLowerCase()
  ) {
    throw new Error(
      `sui-1 package_digest_hex mismatch: build.json=${buildJson.toolchain.package_digest_hex}, modules.json=${digestHex}`,
    );
  }

  const status: 'draft' | 'frozen' = buildJson.status === 'frozen' ? 'frozen' : 'draft';
  const sortedSources = Object.fromEntries(
    Object.entries(sources).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const schemesDir = path.join(WORKSPACE_ROOT, 'packages', 'family-sui', 'src', 'schemes');
  fs.mkdirSync(schemesDir, { recursive: true });

  const suiGen = [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme sui-1. Do not edit by hand.',
    `// Contracts commit: ${contractsCommit}`,
    `// Toolchain: sui ${buildJson.toolchain?.sui_cli ?? 'mainnet-v1.86.1'} (Move ${buildJson.toolchain?.move_edition ?? '2024'}, framework rev ${buildJson.toolchain?.framework_rev ?? 'unknown'})`,
    '// License note (D-148): embedded Move module bytes stay under the zkpaycc/contracts BUSL-1.1 license.',
    '',
    'export const SUI_1_SCHEME = Object.freeze({',
    `  status: ${JSON.stringify(status)} as 'draft' | 'frozen',`,
    `  contractsCommit: ${JSON.stringify(contractsCommit)},`,
    `  sources: Object.freeze(${JSON.stringify(sortedSources, null, 2)}),`,
    `  frameworkRev: ${JSON.stringify(buildJson.toolchain?.framework_rev ?? '')},`,
    `  packageDigestHex: ${JSON.stringify(digestHex)},`,
    `  dependencies: Object.freeze(${JSON.stringify(dump.dependencies)}),`,
    `  modulesBase64: Object.freeze(${JSON.stringify(dump.modules)}),`,
    `  registryModule: 'deposit',`,
    `  registryStruct: 'Registry',`,
    `  freezeListObjectId: '0x00000000000000000000000000000000000000000000000000000000000000cf',`,
    `  accumulatorRootObjectId: '0x0000000000000000000000000000000000000000000000000000000000000acc',`,
    `  treasury: ${JSON.stringify(buildJson.toolchain?.treasury ?? '0x0000000000000000000000000000000000000000000000000000000000000000')},`,
    '} as const);',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(schemesDir, 'sui-1.gen.ts'), suiGen, 'utf8');
  console.log(
    `OK: generated sui-1 scheme file (status=${status}, modules=${String(dump.modules.length)}, digest=${digestHex})`,
  );
}

function generateSolanaV1(contractsDir: string): void {
  const artifactDir = path.join(contractsDir, 'artifacts', 'solana-1');
  const sources = verifySha256Sums(artifactDir);

  const lockPath = path.join(WORKSPACE_ROOT, 'packages', 'family-solana', 'schemes.lock');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as SchemesLock;
  const entry = lock['solana-1'];
  if (entry === undefined) {
    throw new Error(`Missing "solana-1" entry in ${lockPath}`);
  }

  const gitRes = spawnSync('git', ['-C', contractsDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const contractsCommit =
    gitRes.status === 0 && /^[0-9a-f]{40}$/.test(gitRes.stdout.trim())
      ? gitRes.stdout.trim()
      : entry.commit;

  const buildJsonRaw = fs.readFileSync(path.join(artifactDir, 'build.json'), 'utf8');
  const buildJson = JSON.parse(buildJsonRaw) as SolanaBuildJson;
  sources['build.json'] = crypto.createHash('sha256').update(buildJsonRaw, 'utf8').digest('hex');

  const elfBytes = fs.readFileSync(path.join(artifactDir, 'zkpay.so'));
  if (
    elfBytes.length < 64 ||
    elfBytes[0] !== 0x7f ||
    elfBytes[1] !== 0x45 ||
    elfBytes[2] !== 0x4c ||
    elfBytes[3] !== 0x46
  ) {
    throw new Error('Invalid ELF header in artifacts/solana-1/zkpay.so');
  }
  const eFlags = elfBytes.readUInt32LE(48);
  if (eFlags !== 3) {
    throw new Error(`Expected SBPF v3 (e_flags == 3) in zkpay.so, got ${String(eFlags)}`);
  }

  const elfSha256 = crypto.createHash('sha256').update(elfBytes).digest('hex');
  let strippedEnd = elfBytes.length;
  while (strippedEnd > 0 && elfBytes[strippedEnd - 1] === 0) {
    strippedEnd -= 1;
  }
  const programHash = crypto
    .createHash('sha256')
    .update(elfBytes.subarray(0, strippedEnd))
    .digest('hex');

  if (
    buildJson.toolchain?.program_hash !== undefined &&
    buildJson.toolchain.program_hash.toLowerCase() !== programHash.toLowerCase()
  ) {
    throw new Error(
      `solana-1 program_hash mismatch: build.json=${buildJson.toolchain.program_hash}, zkpay.so=${programHash}`,
    );
  }

  // Also vendor the committed Codama IDL alongside schemes.lock for standalone ts-sdk CI verification.
  const idlSrc = path.join(contractsDir, 'solana', 'idl', 'zkpay.json');
  if (fs.existsSync(idlSrc)) {
    const idlDestDir = path.join(WORKSPACE_ROOT, 'packages', 'family-solana', 'idl');
    fs.mkdirSync(idlDestDir, { recursive: true });
    fs.copyFileSync(idlSrc, path.join(idlDestDir, 'zkpay.json'));
    sources['idl/zkpay.json'] = crypto
      .createHash('sha256')
      .update(fs.readFileSync(idlSrc))
      .digest('hex');
  }

  const status: 'draft' | 'frozen' = buildJson.status === 'frozen' ? 'frozen' : 'draft';
  const sortedSources = Object.fromEntries(
    Object.entries(sources).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const schemesDir = path.join(WORKSPACE_ROOT, 'packages', 'family-solana', 'src', 'schemes');
  fs.mkdirSync(schemesDir, { recursive: true });

  const solGen = [
    '/* eslint-disable */',
    '// AUTO-GENERATED by tools/gen-schemes.ts --scheme solana-1. Do not edit by hand.',
    `// Contracts commit: ${contractsCommit}`,
    `// Toolchain: agave ${buildJson.toolchain?.agave ?? '4.3.0'}, solana-verify ${buildJson.toolchain?.solana_verify ?? '0.6.1'}, SBPF ${buildJson.toolchain?.sbpf_version ?? 'v3'}`,
    '// License note (D-148): artifact hashes derive from zkpaycc/contracts (BUSL-1.1).',
    '',
    'export const SOLANA_1_SCHEME = Object.freeze({',
    `  status: ${JSON.stringify(status)} as 'draft' | 'frozen',`,
    `  contractsCommit: ${JSON.stringify(contractsCommit)},`,
    `  sources: Object.freeze(${JSON.stringify(sortedSources, null, 2)}),`,
    `  treasury: ${JSON.stringify(buildJson.toolchain?.treasury ?? 'EfFMQjuLmZCLvpJ8HQAyBmMh6t3zyRsSGtnUosnGKMdb')},`,
    `  programHash: ${JSON.stringify(programHash)},`,
    `  elfLength: ${String(elfBytes.length)},`,
    `  elfStrippedLength: ${String(strippedEnd)},`,
    `  elfSha256: ${JSON.stringify(elfSha256)},`,
    `  sbpfVersion: ${JSON.stringify(buildJson.toolchain?.sbpf_version ?? 'v3')},`,
    '} as const);',
    '',
  ].join('\n');

  const fixtureElfPath = path.join(WORKSPACE_ROOT, 'packages', 'family-solana', 'test', 'fixtures', 'zkpay.so');
  if (fs.existsSync(path.dirname(fixtureElfPath))) {
    fs.copyFileSync(path.join(artifactDir, 'zkpay.so'), fixtureElfPath);
  }

  fs.writeFileSync(path.join(schemesDir, 'solana-1.gen.ts'), solGen, 'utf8');
  console.log(
    `OK: generated solana-1 scheme file (status=${status}, elfLength=${String(elfBytes.length)}, programHash=${programHash})`,
  );
}

function main(): void {
  const args = process.argv.slice(2);
  let scheme: string | undefined;
  let contractsDir: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const next = args[i + 1];
    if (arg === '--scheme' && next !== undefined) {
      scheme = next;
      i += 1;
    } else if (arg === '--contracts' && next !== undefined) {
      contractsDir = path.resolve(next);
      i += 1;
    } else {
      throw new Error(`Unknown argument: "${String(arg)}"`);
    }
  }

  if (scheme === undefined || contractsDir === undefined) {
    throw new Error(
      'Usage: node tools/gen-schemes.ts --scheme eip155-1 --contracts <path-to-contracts>',
    );
  }

  if (scheme === 'eip155-1') {
    generateEip155v1(contractsDir);
    return;
  }
  if (scheme === 'sui-1') {
    generateSuiV1(contractsDir);
    return;
  }
  if (scheme === 'solana-1') {
    generateSolanaV1(contractsDir);
    return;
  }

  throw new Error(`Unsupported scheme: "${scheme}"`);
}

main();
