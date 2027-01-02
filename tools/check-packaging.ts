import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { findUndeclaredImports } from './packaging/bundle.ts';
import {
  findPackageManifestProblems,
  findRootManifestProblems,
  type Manifest,
} from './packaging/manifest.ts';
import { findWorkflowProblems, type Workflow } from './packaging/workflows.ts';

function read(...segments: readonly string[]): unknown {
  return parse(readFileSync(path.join(...segments), 'utf8'));
}

function findSettingProblems(rootDir: string): string[] {
  const changesets = read(rootDir, '.changeset', 'config.json') as { stagedPublishing?: boolean };
  const pnpm = read(rootDir, 'pnpm-workspace.yaml') as { minimumReleaseAge?: number };
  return [
    ...(changesets.stagedPublishing === true ? [] : ['.changeset/config.json: turn on stagedPublishing']),
    ...((pnpm.minimumReleaseAge ?? 0) > 0 ? [] : ['pnpm-workspace.yaml: set minimumReleaseAge']),
  ];
}

export function findPackagingProblems(rootDir: string): string[] {
  const packagesDir = path.join(rootDir, 'packages');
  const workflowsDir = path.join(rootDir, '.github', 'workflows');
  return [
    ...findRootManifestProblems(read(rootDir, 'package.json') as Manifest),
    ...readdirSync(packagesDir).flatMap((name) =>
      findPackageManifestProblems(read(packagesDir, name, 'package.json') as Manifest),
    ),
    ...findUndeclaredImports(path.join(packagesDir, 'chains')),
    ...findUndeclaredImports(path.join(packagesDir, 'sdk')),
    ...findUndeclaredImports(path.join(packagesDir, 'checkout')),
    ...readdirSync(workflowsDir).flatMap((file) =>
      findWorkflowProblems(file, read(workflowsDir, file) as Workflow),
    ),
    ...findSettingProblems(rootDir),
  ];
}

if (import.meta.main) {
  const problems = findPackagingProblems(process.cwd());
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
  else console.log('OK: the packages, their bundles and the release workflows follow the rules');
}
