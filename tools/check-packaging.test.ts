import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkBundleIsolation,
  checkWorkflowsNoNpmToken,
  checkWorkspacePackaging,
  validatePackageJson,
} from './check-packaging.ts';

describe('check-packaging', () => {
  it('passes on the real ts-sdk workspace', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    expect(checkWorkspacePackaging(repoRoot)).toEqual([]);
  });

  it('rejects a CJS require entry in exports', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/core',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        exports: {
          '.': {
            import: './dist/index.js',
            require: './dist/index.cjs',
          },
        },
      },
      { isRoot: false, folderName: 'core' },
    );
    expect(errors.some((e) => e.includes('require'))).toBe(true);
    expect(errors.some((e) => e.includes('.cjs'))).toBe(true);
  });

  it('rejects non-Apache-2.0 license and Node < 26 floor', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/core',
        type: 'module',
        license: 'ISC',
        sideEffects: false,
        engines: { node: '>=22' },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
      },
      { isRoot: false, folderName: 'core' },
    );
    expect(errors.some((e) => e.includes('Apache-2.0'))).toBe(true);
    expect(errors.some((e) => e.includes('>=26'))).toBe(true);
  });

  it('rejects heavy chain SDK placed in dependencies instead of optional peerDependencies', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/sdk',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
        dependencies: {
          viem: '^2.58.14',
        },
      },
      { isRoot: false, folderName: 'sdk' },
    );
    expect(errors.some((e) => e.includes('optional peerDependency'))).toBe(true);
  });

  it('rejects non-canonical repository.url for npm OIDC provenance', () => {
    const errors = validatePackageJson(
      {
        name: '@zkpay/sdk',
        type: 'module',
        license: 'Apache-2.0',
        sideEffects: false,
        engines: { node: '>=26' },
        repository: {
          type: 'git',
          url: 'https://github.com/zkpaycc/ts-sdk.git',
          directory: 'packages/sdk',
        },
        exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
      },
      { isRoot: false, folderName: 'sdk' },
    );
    expect(errors.some((e) => e.includes('git+https://github.com/zkpaycc/ts-sdk.git'))).toBe(true);
  });

  it('rejects un-staged publish, leaked NPM_TOKEN in build jobs, and missing stagedPublishing', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-pkg-check-'));
    try {
      fs.mkdirSync(path.join(tmpDir, '.github', 'workflows'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, '.changeset'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'pnpm-workspace.yaml'), 'minimumReleaseAge: 4320\n');
      fs.writeFileSync(path.join(tmpDir, '.changeset', 'config.json'), JSON.stringify({ access: 'public' }));
      fs.writeFileSync(
        path.join(tmpDir, '.github', 'workflows', 'ci.yml'),
        'jobs:\n  test:\n    env:\n      NPM_TOKEN: ${{ secrets.NPM_TOKEN }}\n',
      );
      fs.writeFileSync(
        path.join(tmpDir, '.github', 'workflows', 'publish.yml'),
        [
          'jobs:',
          '  build-and-pack:',
          '    env:',
          '      NPM_TOKEN: ${{ secrets.NPM_TOKEN }}',
          '    steps:',
          '      - run: git merge-base --is-ancestor a b && changeset pack --out-dir release-pack',
          '  stage:',
          '    environment:',
          '      name: npm-release',
          '    steps:',
          '      - uses: actions/checkout@v7.0.1',
          '        with:',
          '          persist-credentials: false',
          '      - run: pnpm exec changeset publish --from-pack-dir release-pack --no-git-tag',
        ].join('\n'),
      );

      const errors = checkWorkflowsNoNpmToken(tmpDir);
      expect(errors.some((e) => e.includes('ci.yml: NPM_TOKEN'))).toBe(true);
      expect(errors.some((e) => e.includes('must use staged publishing (--stage)'))).toBe(true);
      expect(errors.some((e) => e.includes('PNPM_CONFIG_PROVENANCE'))).toBe(true);
      expect(errors.some((e) => e.includes('must not be exposed to unprivileged'))).toBe(true);
      expect(errors.some((e) => e.includes('stagedPublishing'))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('checkBundleIsolation', () => {
  let sdkDir: string;

  function writeSdk(files: Readonly<Record<string, string>>): void {
    for (const [name, code] of Object.entries(files)) {
      const file = path.join(sdkDir, 'dist', name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, code);
    }
  }

  beforeEach(() => {
    sdkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-sdk-isolation-'));
    fs.writeFileSync(
      path.join(sdkDir, 'package.json'),
      JSON.stringify({
        dependencies: { '@noble/hashes': '^2.5.1' },
        exports: {
          './evm': { default: './dist/evm/index.js' },
          './evm/sweep': { default: './dist/evm/sweep.js' },
        },
      }),
    );
  });

  afterEach(() => {
    fs.rmSync(sdkDir, { recursive: true, force: true });
  });

  it('allows a chain library behind a sweep export', () => {
    writeSdk({
      'evm/index.js': 'import { a } from "../shared.js";',
      'evm/sweep.js': 'import { a } from "../shared.js";\nimport { encodeFunctionData } from "viem";',
      'shared.js': 'import { sha256 } from "@noble/hashes/sha2.js";\nexport const a = sha256;',
    });
    expect(checkBundleIsolation(sdkDir)).toEqual([]);
  });

  it.each([
    ['a static import', 'import { a } from "viem"; console.log(a);', 'viem'],
    ['a subpath import', 'export { base } from "viem/chains";', 'viem/chains'],
    ['a side-effect import', 'import "viem";', 'viem'],
    ['a dynamic import', 'await import(/* @vite-ignore */ "viem");', 'viem'],
    ['a minified dynamic import', 'await import(`viem`);', 'viem'],
    ['a Node builtin', 'import "node:fs";', 'node:fs'],
  ])('rejects %s in a shared chunk', (_name, code, specifier) => {
    writeSdk({ 'evm/index.js': 'import "../shared.js";', 'evm/sweep.js': '', 'shared.js': code });
    expect(checkBundleIsolation(sdkDir)).toEqual([
      `packages/sdk: export "./evm" loads "${specifier}", which is not a dependency`,
    ]);
  });

  it('rejects an adapter root that loads its own sweep file', () => {
    writeSdk({ 'evm/index.js': 'import "./sweep.js";', 'evm/sweep.js': 'import "viem";' });
    expect(checkBundleIsolation(sdkDir)).toHaveLength(1);
  });

  it('reports an export that is not built', () => {
    expect(checkBundleIsolation(sdkDir)).toHaveLength(2);
  });
});
