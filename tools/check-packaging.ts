import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HEAVY_CHAIN_SDKS = new Set([
  'viem',
  '@solana/kit',
  '@solana-program/system',
  '@solana-program/token',
  '@solana-program/token-2022',
  '@mysten/sui',
]);

const CHAIN_LIBRARY_EXPORTS = new Set([
  './evm/sweep',
  './solana/sweep',
  './sui/sweep',
  './sui/grpc',
]);

const IMPORT_SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g;

export interface PackageJsonLike {
  readonly name?: string;
  readonly private?: boolean;
  readonly type?: string;
  readonly license?: string;
  readonly sideEffects?: boolean;
  readonly main?: string;
  readonly engines?: Readonly<Record<string, string>>;
  readonly repository?: {
    readonly type?: string;
    readonly url?: string;
    readonly directory?: string;
  };
  readonly exports?: unknown;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkExportsNoCjs(exportsField: unknown, pkgName: string, errors: string[]): void {
  if (exportsField === undefined) {
    errors.push(`${pkgName}: missing "exports" map`);
    return;
  }

  function walk(node: unknown, keyPath: string): void {
    if (typeof node === 'string') {
      if (node.endsWith('.cjs') || node.endsWith('.cts')) {
        errors.push(`${pkgName}: CJS target forbidden at exports.${keyPath} (${node})`);
      }
      return;
    }
    if (!isRecord(node)) {
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'require') {
        errors.push(`${pkgName}: CJS "require" condition forbidden at exports.${keyPath}`);
      }
      walk(v, keyPath.length > 0 ? `${keyPath}.${k}` : k);
    }
  }

  walk(exportsField, '');
}

export function validatePackageJson(
  pkg: PackageJsonLike,
  options: { readonly isRoot: boolean; readonly folderName?: string },
): string[] {
  const errors: string[] = [];
  const label = pkg.name ?? options.folderName ?? 'unknown-package';

  if (pkg.type !== 'module') {
    errors.push(`${label}: "type" must be "module" (ESM-only per D-169)`);
  }
  if (pkg.license !== 'Apache-2.0') {
    errors.push(`${label}: "license" must be "Apache-2.0" (per D-148)`);
  }
  if (pkg.engines?.['node'] !== '>=26') {
    errors.push(`${label}: engines.node must be ">=26" (per D-153/D-169)`);
  }
  if (pkg.main !== undefined) {
    errors.push(`${label}: legacy "main" field is disallowed in ESM-only packages; use "exports"`);
  }

  const allDepMaps = [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies];
  for (const map of allDepMaps) {
    if (map !== undefined && 'ethers' in map) {
      errors.push(`${label}: "ethers" is forbidden everywhere (D-93)`);
    }
  }

  if (options.isRoot) {
    if (pkg.devDependencies !== undefined) {
      for (const [dep, spec] of Object.entries(pkg.devDependencies)) {
        if (spec.startsWith('^') || spec.startsWith('~') || spec === '*' || spec === 'latest') {
          errors.push(`${label}: root devDependency "${dep}" must use an exact pin (got "${spec}")`);
        }
      }
    }
    return errors;
  }

  if (pkg.sideEffects !== false) {
    errors.push(`${label}: published package must declare "sideEffects": false`);
  }

  if (pkg.repository !== undefined && pkg.repository.url !== 'git+https://github.com/zkpaycc/ts-sdk.git') {
    errors.push(
      `${label}: repository.url must be canonical "git+https://github.com/zkpaycc/ts-sdk.git" for npm OIDC provenance (got "${pkg.repository.url ?? ''}")`,
    );
  }

  checkExportsNoCjs(pkg.exports, label, errors);

  const isRecoverCli = options.folderName === 'recover';

  if (pkg.dependencies !== undefined) {
    for (const [dep, spec] of Object.entries(pkg.dependencies)) {
      if (!isRecoverCli && HEAVY_CHAIN_SDKS.has(dep)) {
        errors.push(
          `${label}: heavy chain library "${dep}" must be an optional peerDependency, not a dependency (D-169/D-174)`,
        );
      }
      if (!isRecoverCli && !spec.startsWith('^') && !spec.startsWith('workspace:^')) {
        errors.push(
          `${label}: published library dependency "${dep}" must use a "^" or "workspace:^" range (got "${spec}")`,
        );
      }
    }
  }

  if (pkg.peerDependencies !== undefined) {
    for (const [dep, spec] of Object.entries(pkg.peerDependencies)) {
      if (!spec.startsWith('^')) {
        errors.push(`${label}: peerDependency "${dep}" must use a "^" range (got "${spec}")`);
      }
      if (HEAVY_CHAIN_SDKS.has(dep) && pkg.peerDependenciesMeta?.[dep]?.optional !== true) {
        errors.push(`${label}: heavy chain peerDependency "${dep}" must be marked optional`);
      }
    }
  }

  return errors;
}

function packageNameOf(specifier: string): string {
  return specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/');
}

function collectReachableFiles(entry: string, seen = new Map<string, readonly string[]>()): Map<string, readonly string[]> {
  if (seen.has(entry)) {
    return seen;
  }
  const code = fs.readFileSync(entry, 'utf8');
  const specifiers = [...code.matchAll(IMPORT_SPECIFIER)].map((match) => match[1] ?? '');
  seen.set(entry, specifiers);
  for (const specifier of specifiers.filter((s) => s.startsWith('.'))) {
    collectReachableFiles(path.resolve(path.dirname(entry), specifier), seen);
  }
  return seen;
}

/** Only the exports in `CHAIN_LIBRARY_EXPORTS` may load a chain library, directly or through a shared chunk. */
export function checkBundleIsolation(sdkDir: string): string[] {
  const pkg = JSON.parse(fs.readFileSync(path.join(sdkDir, 'package.json'), 'utf8')) as {
    readonly exports: Readonly<Record<string, { readonly default: string }>>;
  };
  const entries = Object.entries(pkg.exports).map(([name, target]) => ({
    name,
    file: path.join(sdkDir, target.default),
  }));
  const notBuilt = entries.filter(({ file }) => !fs.existsSync(file));
  if (notBuilt.length > 0) {
    return notBuilt.map(({ name }) => `packages/sdk: export "${name}" is not built`);
  }

  const chainLibraryFiles = new Set(
    entries.filter(({ name }) => CHAIN_LIBRARY_EXPORTS.has(name)).map(({ file }) => file),
  );
  return entries
    .filter(({ name }) => !CHAIN_LIBRARY_EXPORTS.has(name))
    .flatMap(({ name, file }) =>
      [...collectReachableFiles(file)].flatMap(([reached, specifiers]) => {
        const leaks = specifiers.filter((s) => HEAVY_CHAIN_SDKS.has(packageNameOf(s)));
        const via = path.relative(sdkDir, reached);
        return [
          ...leaks.map((s) => `packages/sdk: export "${name}" loads "${s}" through ${via}`),
          ...(chainLibraryFiles.has(reached) ? [`packages/sdk: export "${name}" loads ${via}`] : []),
        ];
      }),
    );
}

export function checkWorkflowsNoNpmToken(rootDir: string): string[] {
  const errors: string[] = [];
  const wfDir = path.join(rootDir, '.github', 'workflows');
  if (fs.existsSync(wfDir)) {
    for (const entry of fs.readdirSync(wfDir)) {
      if (!entry.endsWith('.yml') && !entry.endsWith('.yaml')) {
        continue;
      }
      const fullPath = path.join(wfDir, entry);
      const content = fs.readFileSync(fullPath, 'utf8');
      if (content.includes('NODE_AUTH_TOKEN')) {
        errors.push(`.github/workflows/${entry}: NODE_AUTH_TOKEN is forbidden; use ephemeral PNPM_CONFIG_NPMRC_AUTH_FILE or OIDC`);
      }
      if (entry !== 'publish.yml') {
        if (content.includes('NPM_TOKEN')) {
          errors.push(`.github/workflows/${entry}: NPM_TOKEN is only permitted in the isolated stage job of publish.yml`);
        }
        continue;
      }

      if (/^\s*registry-url\s*:/m.test(content)) {
        errors.push(
          '.github/workflows/publish.yml: registry-url in setup-node breaks npm OIDC fallback and writes global .npmrc',
        );
      }
      if (!content.includes('name: npm-release')) {
        errors.push(
          '.github/workflows/publish.yml: stage job must target protected environment "npm-release"',
        );
      }
      if (!content.includes('git merge-base --is-ancestor')) {
        errors.push(
          '.github/workflows/publish.yml: must verify tagged commit is an ancestor of origin/main',
        );
      }
      if (!content.includes('changeset pack') || !content.includes('--from-pack-dir')) {
        errors.push(
          '.github/workflows/publish.yml: must isolate build/pack from staging via changeset pack + --from-pack-dir',
        );
      }
      if (!content.includes('changeset publish --from-pack-dir release-pack --stage')) {
        errors.push(
          '.github/workflows/publish.yml: must use staged publishing (--stage) so CI cannot publish without human 2FA approval',
        );
      }
      if (!content.includes("PNPM_CONFIG_PROVENANCE: 'true'")) {
        errors.push(
          '.github/workflows/publish.yml: must set PNPM_CONFIG_PROVENANCE to true for pnpm 12 provenance attestations',
        );
      }
      if (!content.includes('persist-credentials: false')) {
        errors.push(
          '.github/workflows/publish.yml: checkout steps must set persist-credentials: false',
        );
      }

      const stageJobIndex = content.indexOf('\n  stage:');
      const beforeStageJob = stageJobIndex === -1 ? content : content.slice(0, stageJobIndex);
      if (beforeStageJob.includes('NPM_TOKEN')) {
        errors.push(
          '.github/workflows/publish.yml: NPM_TOKEN must not be exposed to unprivileged verify/build-and-pack jobs',
        );
      }
    }
  }

  const changesetConfigPath = path.join(rootDir, '.changeset', 'config.json');
  if (fs.existsSync(changesetConfigPath)) {
    const csConfig = JSON.parse(fs.readFileSync(changesetConfigPath, 'utf8')) as {
      stagedPublishing?: boolean;
    };
    if (csConfig.stagedPublishing !== true) {
      errors.push('.changeset/config.json: must set "stagedPublishing": true');
    }
  }

  const wsFile = path.join(rootDir, 'pnpm-workspace.yaml');
  if (fs.existsSync(wsFile)) {
    const wsContent = fs.readFileSync(wsFile, 'utf8');
    if (!/minimumReleaseAge\s*:\s*\d+/.test(wsContent)) {
      errors.push('pnpm-workspace.yaml: must declare minimumReleaseAge dependency cooldown');
    }
  }

  return errors;
}

export function checkWorkspacePackaging(rootDir: string): string[] {
  const errors: string[] = [];

  const rootPkgPath = path.join(rootDir, 'package.json');
  const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8')) as PackageJsonLike;
  errors.push(...validatePackageJson(rootPkg, { isRoot: true }));

  const packagesDir = path.join(rootDir, 'packages');
  const pkgFolders = fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const folder of pkgFolders) {
    const pkgPath = path.join(packagesDir, folder, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as PackageJsonLike;
    errors.push(...validatePackageJson(pkg, { isRoot: false, folderName: folder }));
  }

  errors.push(...checkBundleIsolation(path.join(rootDir, 'packages', 'sdk')));
  errors.push(...checkWorkflowsNoNpmToken(rootDir));

  return errors;
}

function runCli(): void {
  const rootDir = process.cwd();
  const errors = checkWorkspacePackaging(rootDir);
  if (errors.length > 0) {
    console.error(`FAIL packaging check (${String(errors.length)} error(s)):`);
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log('OK: workspace packaging, ESM-only exports, D-148/D-153/D-169/D-174 rules verified');
}

const currentFile = fileURLToPath(import.meta.url);
const entryArg = process.argv[1];
if (entryArg !== undefined && path.resolve(entryArg) === currentFile) {
  runCli();
}
