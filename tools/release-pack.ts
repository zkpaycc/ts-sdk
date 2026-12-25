import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

interface Release {
  readonly name: string;
  readonly version: string;
  readonly tag: string;
  readonly tarball: { readonly path: string; readonly integrity: string };
}

interface PublishPlan {
  readonly plan: readonly (readonly (Release & { readonly kind: string })[])[];
}

function readReleases(packDir: string): readonly Release[] {
  const { plan } = JSON.parse(
    readFileSync(path.join(packDir, 'publish-plan.json'), 'utf8'),
  ) as PublishPlan;
  return plan.flat().filter(({ kind }) => kind === 'publish');
}

function integrityOf(packDir: string, { tarball }: Release, algorithm: 'sha256' | 'sha512'): string {
  const bytes = readFileSync(path.join(packDir, tarball.path));
  return `${algorithm}-${hash(algorithm, bytes, 'base64')}`;
}

/** Why the packed folder of `changeset pack` must not go to npm under this dist-tag. */
export function findReleaseProblems(packDir: string, distTag: string): string[] {
  const releases = readReleases(packDir);
  if (releases.length === 0) return ['no package has a version that npm does not have yet'];
  return releases.flatMap((release) => {
    const name = `${release.name}@${release.version}`;
    const fittingTag = release.version.includes('-') ? 'next' : 'latest';
    return [
      ...(fittingTag === distTag ? [] : [`${name} belongs to "${fittingTag}", not to "${distTag}"`]),
      ...(release.tag === distTag ? [] : [`${name} is planned for "${release.tag}"`]),
      ...(integrityOf(packDir, release, 'sha256') === release.tarball.integrity
        ? []
        : [`${release.tarball.path} is not the file that was packed`]),
    ];
  });
}

/** What the person who approves the release compares with npm, in Markdown. */
export function renderReleaseSummary(packDir: string): string {
  return [
    '## Waiting for approval on npm',
    '',
    '| Package | Version | Tag | Integrity |',
    '| --- | --- | --- | --- |',
    ...readReleases(packDir).map(
      (release) =>
        `| \`${release.name}\` | \`${release.version}\` | \`${release.tag}\` | \`${integrityOf(packDir, release, 'sha512')}\` |`,
    ),
    '',
    'Run `npm stage list`, compare the integrity, then `npm stage approve <stage-id>` with 2FA.',
    '',
  ].join('\n');
}

if (import.meta.main) {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { 'dist-tag': { type: 'string' } },
  });
  const [command, packDir] = positionals;
  if (command === 'summary' && packDir !== undefined) {
    console.log(renderReleaseSummary(packDir));
  } else if (command === 'check' && packDir !== undefined && values['dist-tag'] !== undefined) {
    const problems = findReleaseProblems(packDir, values['dist-tag']);
    for (const problem of problems) console.error(`FAIL ${problem}`);
    if (problems.length > 0) process.exitCode = 1;
    else console.log(`OK: ${packDir} can go to npm as "${values['dist-tag']}"`);
  } else {
    throw new Error('Usage: release-pack.ts check <folder> --dist-tag <tag> | summary <folder>');
  }
}
