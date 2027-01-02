import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { preProcessFile } from 'typescript';

/** The README tells apps to install these next to the SDK, and only for these imports. */
const CHAIN_LIBRARIES: Readonly<Record<string, string>> = {
  './evm/pay': 'viem',
  './evm/sweep': 'viem',
  './solana/pay': '@solana/kit',
  './solana/sweep': '@solana/kit',
  './sui/pay': '@mysten/sui',
  './sui/sweep': '@mysten/sui',
  './sui/grpc': '@mysten/sui',
};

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
    const chainLibrary = packageName === '@zkpay/chains' ? CHAIN_LIBRARIES[name] : undefined;
    const isDeclared = (library: string): boolean =>
      library === chainLibrary || Object.hasOwn(dependencies, library);
    const types = listTypeImports(path.resolve(sdkDir, target.types));
    return [...new Set([...listExternalImports(file), ...types])]
      .filter((specifier) => !isDeclared(packageOf(specifier)))
      .map((specifier) => `${packageName}: "${name}" loads ${specifier}, which is not a dependency`);
  });
}
