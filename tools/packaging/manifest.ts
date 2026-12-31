const CHAIN_LIBRARIES = [
  '@mysten/sui',
  '@solana-program/system',
  '@solana-program/token',
  '@solana-program/token-2022',
  '@solana/kit',
  'viem',
];

/** npm compares this with the repository in the provenance of a release. */
const REPOSITORY = 'git+https://github.com/zkpaycc/ts-sdk.git';

type Versions = Readonly<Record<string, string>>;

export interface Manifest {
  readonly name: string;
  readonly type?: string;
  readonly license?: string;
  readonly engines?: Versions;
  readonly main?: string;
  readonly sideEffects?: boolean | readonly string[] | undefined;
  readonly repository?: { readonly url?: string };
  readonly bin?: unknown;
  readonly exports?: unknown;
  readonly dependencies?: Versions;
  readonly devDependencies?: Versions;
  readonly peerDependencies?: Versions;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
}

type Rule = readonly [holds: boolean, problem: string];

function brokenRules(name: string, rules: readonly Rule[]): string[] {
  return rules.filter(([holds]) => !holds).map(([, problem]) => `${name}: ${problem}`);
}

function basicRules({ type, license, engines, main, ...manifest }: Manifest): readonly Rule[] {
  const installed = [manifest.dependencies, manifest.devDependencies, manifest.peerDependencies];
  return [
    [type === 'module', '"type" has to be "module"'],
    [license === 'Apache-2.0', '"license" has to be "Apache-2.0"'],
    [engines?.['node'] === '>=26', '"engines.node" has to be ">=26"'],
    [main === undefined, '"main" is for CommonJS, use "exports"'],
    [!installed.some((versions) => versions?.['ethers']), 'use viem instead of ethers'],
  ];
}

export function findRootManifestProblems(manifest: Manifest): string[] {
  return brokenRules(manifest.name, [
    ...basicRules(manifest),
    ...Object.entries(manifest.devDependencies ?? {}).map(
      ([dependency, range]): Rule => [
        range.startsWith('workspace:') || /^(npm:.+@)?\d/.test(range),
        `pin the exact version of ${dependency}`,
      ],
    ),
  ]);
}

function hasCommonJs(exports: unknown): boolean {
  if (typeof exports === 'string') return /\.c[jt]s$/.test(exports);
  if (typeof exports !== 'object' || exports === null) return false;
  return 'require' in exports || Object.values(exports).some(hasCommonJs);
}

/** A library leaves the choice of versions to its user. A program brings what it was tested with. */
function dependencyRules(manifest: Manifest, isProgram: boolean): readonly Rule[] {
  const { dependencies = {}, peerDependencies = {}, peerDependenciesMeta = {} } = manifest;
  if (isProgram) return [];
  return [
    ...Object.entries(dependencies).flatMap(([dependency, range]): readonly Rule[] => [
      [/^(workspace:)?\^/.test(range), `${dependency} needs a range with ^`],
      [!CHAIN_LIBRARIES.includes(dependency), `${dependency} has to be an optional peer dependency`],
    ]),
    ...Object.entries(peerDependencies).flatMap(([dependency, range]): readonly Rule[] => [
      [range.startsWith('^'), `${dependency} needs a range with ^`],
      [
        !CHAIN_LIBRARIES.includes(dependency) || peerDependenciesMeta[dependency]?.optional === true,
        `${dependency} has to be an optional peer dependency`,
      ],
    ]),
  ];
}

export function findPackageManifestProblems(manifest: Manifest): string[] {
  const { exports, repository, sideEffects } = manifest;
  const isProgram = manifest.name === 'zkpay-recover';
  return brokenRules(manifest.name, [
    ...basicRules(manifest),
    ...dependencyRules(manifest, isProgram),
    [
      sideEffects === false || Array.isArray(sideEffects),
      '"sideEffects" has to be false or a list of files',
    ],
    [repository?.url === REPOSITORY, `"repository.url" has to be "${REPOSITORY}"`],
    [exports !== undefined, '"exports" is missing'],
    [!hasCommonJs(exports), '"exports" offers CommonJS'],
  ]);
}
