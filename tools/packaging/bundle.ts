import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { preProcessFile } from 'typescript';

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
  readonly exports: Readonly<Record<string, { readonly types: string; readonly default: string }>>;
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

function listTypeImports(entryPoint: string): string[] {
  const files = new Set([entryPoint]);
  const packages = new Set<string>();
  for (const file of files) {
    for (const { fileName } of preProcessFile(readFileSync(file, 'utf8')).importedFiles) {
      if (fileName.startsWith('.')) {
        files.add(path.resolve(path.dirname(file), fileName.replace(/\.js$/, '.d.ts')));
      } else {
        packages.add(fileName);
      }
    }
  }
  return [...packages];
}

export function findUndeclaredImports(sdkDir: string): string[] {
  const { name: packageName = '@zkpay/sdk', exports, dependencies } = JSON.parse(
    readFileSync(path.join(sdkDir, 'package.json'), 'utf8'),
  ) as SdkManifest;
  return Object.entries(exports).flatMap(([name, target]) => {
    const file = path.join(sdkDir, target.default);
    if (!existsSync(file)) return [`${packageName}: "${name}" is not built`];
    if (packageName === '@zkpay/sdk' && NEEDS_CHAIN_LIBRARY.includes(name)) return [];
    const types = listTypeImports(path.resolve(sdkDir, target.types));
    return [...new Set([...listExternalImports(file), ...types])]
      .filter((specifier) => !Object.hasOwn(dependencies, packageOf(specifier)))
      .map((specifier) => `${packageName}: "${name}" loads ${specifier}, which is not a dependency`);
  });
}
