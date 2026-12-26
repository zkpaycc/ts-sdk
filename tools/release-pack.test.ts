import { hash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findReleaseProblems, renderReleaseSummary } from './release-pack.ts';

const TARBALL = 'the packed bytes';
const RELEASE = {
  kind: 'publish',
  name: '@zkpay/sdk',
  version: '2.3.0',
  tag: 'latest',
  tarball: {
    path: 'packages/zkpay-sdk-2.3.0.tgz',
    integrity: `sha256-${hash('sha256', TARBALL, 'base64')}`,
  },
};

describe('a packed release', () => {
  let packDir: string;

  beforeEach(() => {
    packDir = mkdtempSync(path.join(tmpdir(), 'zkpay-release-'));
    mkdirSync(path.join(packDir, 'packages'));
    writeFileSync(path.join(packDir, RELEASE.tarball.path), TARBALL);
  });

  afterEach(() => {
    rmSync(packDir, { recursive: true, force: true });
  });

  const plan = (...releases: readonly unknown[]): void => {
    writeFileSync(path.join(packDir, 'publish-plan.json'), JSON.stringify({ version: 1, plan: [releases] }));
  };

  it('is ready when every version fits the tag and every tarball is the packed one', () => {
    plan(RELEASE, { kind: 'tag-only', name: 'private-package', version: '0.0.0' });
    expect(findReleaseProblems(packDir, 'latest')).toEqual([]);
  });

  it('is refused without a new version', () => {
    plan();
    expect(findReleaseProblems(packDir, 'latest')).toEqual([
      'no package has a version that npm does not have yet',
    ]);
  });

  it('is refused when a prerelease would become the latest version', () => {
    plan({ ...RELEASE, version: '2.3.0-next.0' });
    expect(findReleaseProblems(packDir, 'latest')).toEqual([
      '@zkpay/sdk@2.3.0-next.0 belongs to "next", not to "latest"',
    ]);
  });

  it('is refused when the plan holds another tag', () => {
    plan({ ...RELEASE, tag: 'next' });
    expect(findReleaseProblems(packDir, 'latest')).toEqual([
      '@zkpay/sdk@2.3.0 is planned for "next"',
    ]);
  });

  it('is refused when a tarball was changed after packing', () => {
    plan(RELEASE);
    writeFileSync(path.join(packDir, RELEASE.tarball.path), 'other bytes');
    expect(findReleaseProblems(packDir, 'latest')).toEqual([
      'packages/zkpay-sdk-2.3.0.tgz is not the file that was packed',
    ]);
  });

  it('has a summary with the integrity that npm shows', () => {
    plan(RELEASE);
    expect(renderReleaseSummary(packDir)).toContain(
      `| \`@zkpay/sdk\` | \`2.3.0\` | \`latest\` | \`sha512-${hash('sha512', TARBALL, 'base64')}\` |`,
    );
  });
});
