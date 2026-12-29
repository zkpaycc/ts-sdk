import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';

/** Only these exports of `@zkpay/sdk` may load a chain library. */
const NEEDS_CHAIN_LIBRARY = [
  './evm/pay',
  './evm/sweep',
  './solana/pay',
  './solana/sweep',
  './sui/pay',
  './sui/sweep',
  './sui/grpc',
];

interface SdkManifest {
  readonly name?: string;
  readonly exports: Readonly<Record<string, { readonly default: string }>>;
  readonly dependencies: Readonly<Record<string, string>>;
}

function packageOf(specifier: string): string {
  return specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/');
}

function listExternalImports(entryPoint: string): string[] {
  const { metafile } = buildSync({
    entryPoints: [entryPoint],
    bundle: true,
    format: 'esm',
    metafile: true,
    packages: 'external',
    platform: 'node',
    write: false,
  });
  const imports = Object.values(metafile.inputs).flatMap((input) => input.imports);
  return [...new Set(imports.filter(({ external }) => external).map((each) => each.path))];
}

/** A user of one chain must not have to install the libraries of the others. */
export function findUndeclaredImports(sdkDir: string): string[] {
  const { name: packageName = '@zkpay/sdk', exports, dependencies } = JSON.parse(
    readFileSync(path.join(sdkDir, 'package.json'), 'utf8'),
  ) as SdkManifest;
  return Object.entries(exports).flatMap(([name, target]) => {
    const file = path.join(sdkDir, target.default);
    if (!existsSync(file)) return [`${packageName}: "${name}" is not built`];
    if (packageName === '@zkpay/sdk' && NEEDS_CHAIN_LIBRARY.includes(name)) return [];
    return listExternalImports(file)
      .filter((specifier) => !Object.hasOwn(dependencies, packageOf(specifier)))
      .map((specifier) => `${packageName}: "${name}" loads ${specifier}, which is not a dependency`);
  });
}
