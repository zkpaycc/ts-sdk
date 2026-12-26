import { execFileSync } from 'node:child_process';
import { globSync } from 'node:fs';
import path from 'node:path';

const REQUIRED_FLAGS = [
  'strict',
  'noUncheckedIndexedAccess',
  'exactOptionalPropertyTypes',
  'noImplicitOverride',
  'noPropertyAccessFromIndexSignature',
  'noImplicitReturns',
  'noFallthroughCasesInSwitch',
];

/** `strict` turns these on, and a config can still turn one of them off. */
const PARTS_OF_STRICT = [
  'alwaysStrict',
  'noImplicitAny',
  'noImplicitThis',
  'strictBindCallApply',
  'strictFunctionTypes',
  'strictNullChecks',
  'strictPropertyInitialization',
  'useUnknownInCatchVariables',
];

const TSC = path.resolve(import.meta.dirname, '..', 'node_modules', '.bin', 'tsc');

function findLooseFlags(tsconfig: string): string[] {
  const resolved = execFileSync(TSC, ['--showConfig', '-p', tsconfig], { encoding: 'utf8' });
  const { compilerOptions = {} } = JSON.parse(resolved) as {
    readonly compilerOptions?: Readonly<Record<string, unknown>>;
  };
  return [
    ...REQUIRED_FLAGS.filter((flag) => compilerOptions[flag] !== true),
    ...PARTS_OF_STRICT.filter((flag) => compilerOptions[flag] === false),
  ];
}

/** The strict flags that are off, by tsconfig file. */
export function checkTsconfigs(rootDir: string): ReadonlyMap<string, readonly string[]> {
  const files = globSync('**/tsconfig*.json', {
    cwd: rootDir,
    exclude: ['**/node_modules/**', '**/dist/**'],
  });
  return new Map(files.sort().map((file) => [file, findLooseFlags(path.join(rootDir, file))]));
}

if (import.meta.main) {
  const looseFlags = checkTsconfigs(process.cwd());
  if (looseFlags.size === 0) throw new Error('Found no tsconfig to check');
  for (const [file, flags] of looseFlags) {
    if (flags.length === 0) continue;
    console.error(`FAIL ${file}: ${flags.join(', ')}`);
    process.exitCode = 1;
  }
  if (process.exitCode === undefined) {
    console.log(`OK: every strict flag is on in ${String(looseFlags.size)} tsconfig files`);
  }
}
