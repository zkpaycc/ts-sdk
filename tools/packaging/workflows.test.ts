import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { findWorkflowProblems, type Workflow } from './workflows.ts';

const WORKFLOWS_DIR = path.resolve(import.meta.dirname, '..', '..', '.github', 'workflows');
const publishYaml = readFileSync(path.join(WORKFLOWS_DIR, 'publish.yml'), 'utf8');

function findProblems(file: string, yaml: string): string[] {
  return findWorkflowProblems(file, parse(yaml) as Workflow);
}

describe('findWorkflowProblems', () => {
  it('accepts the release workflow', () => {
    expect(findProblems('publish.yml', publishYaml)).toEqual([]);
  });

  it.each([
    [
      'without its protected environment',
      'name: npm-release',
      'name: production',
      'job "stage" has to run in the environment npm-release',
    ],
    [
      'with the npm token in the build',
      'DIST_TAG: ${{',
      'NPM_TOKEN: ${{',
      'only the job "stage" may read NPM_TOKEN',
    ],
    [
      'without the check for main',
      'git merge-base --is-ancestor',
      'git merge-base',
      'check that the tag is on main first',
    ],
    ['without a packing job', 'changeset pack', 'changeset version', 'pack in a job without the npm token'],
    [
      'that packs again when it publishes',
      'publish --from-pack-dir release-pack',
      'publish',
      'publish the tarballs that were packed',
    ],
    [
      'that publishes at once',
      '--stage --no-git-tag',
      '--no-git-tag',
      'publish with --stage, so that a person approves it',
    ],
    ['without provenance', "PROVENANCE: 'true'", "PROVENANCE: 'false'", 'publish with provenance'],
    [
      'with a checkout that keeps its token',
      'persist-credentials: false',
      'persist-credentials: true',
      'every checkout needs persist-credentials: false',
    ],
    [
      'with a registry-url',
      'node-version-file: .nvmrc',
      'registry-url: https://registry.npmjs.org',
      'registry-url writes a token into .npmrc, which turns off trusted publishing',
    ],
  ])('refuses the release workflow %s', (_, find, replacement, problem) => {
    expect(publishYaml).toContain(find);
    expect(findProblems('publish.yml', publishYaml.replace(find, replacement))).toEqual([
      `publish.yml: ${problem}`,
    ]);
  });

  it('refuses the npm token in every other workflow', () => {
    expect(findProblems('ci.yml', 'jobs: { test: { env: { NPM_TOKEN: x } } }')).toEqual([
      'ci.yml: only publish.yml may read NPM_TOKEN',
    ]);
  });

  it('refuses NODE_AUTH_TOKEN in every workflow', () => {
    const withToken = publishYaml.replace('GH_TOKEN', 'NODE_AUTH_TOKEN');
    expect(findProblems('publish.yml', withToken)).toEqual([
      'publish.yml: NODE_AUTH_TOKEN turns off trusted publishing',
    ]);
  });

  it('pins the browser-vectors Playwright container image to @playwright/test in packages/core', () => {
    const ci = parse(readFileSync(path.join(WORKFLOWS_DIR, 'ci.yml'), 'utf8')) as {
      readonly jobs: {
        readonly 'browser-vectors': {
          readonly container: { readonly image: string };
        };
      };
    };
    const corePkg = JSON.parse(
      readFileSync(path.resolve(WORKFLOWS_DIR, '..', '..', 'packages', 'core', 'package.json'), 'utf8'),
    ) as { readonly devDependencies: Readonly<Record<string, string>> };
    const playwrightVersion = corePkg.devDependencies['@playwright/test'];
    expect(ci.jobs['browser-vectors'].container.image).toBe(
      `mcr.microsoft.com/playwright:v${String(playwrightVersion)}-resolute`,
    );
  });
});
