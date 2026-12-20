/**
 * Generates `packages/sdk/src/api/types.gen.ts` from the pinned OpenAPI 3.1.0 snapshot in
 * `packages/sdk/openapi/openapi.json` using exact-pinned `openapi-typescript` (`SDK-11`).
 *
 * Usage:
 *   node tools/gen-openapi-types.ts          # regenerate in place
 *   node tools/gen-openapi-types.ts --check  # fail with exit code 1 on any drift or SHA mismatch
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';

interface SourceMeta {
  readonly repo: string;
  readonly path: string;
  readonly commit: string;
  readonly sha256: string;
}

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, '..');
const openApiPath = resolve(rootDir, 'packages/sdk/openapi/openapi.json');
const sourceMetaPath = resolve(rootDir, 'packages/sdk/openapi/source.json');
const outPath = resolve(rootDir, 'packages/sdk/src/api/types.gen.ts');

const checkMode = process.argv.includes('--check');

const rawSpec = readFileSync(openApiPath);
const actualSha = createHash('sha256').update(rawSpec).digest('hex');
const sourceMeta = JSON.parse(readFileSync(sourceMetaPath, 'utf8')) as SourceMeta;

if (actualSha !== sourceMeta.sha256) {
  process.stderr.write(
    `OpenAPI SHA-256 mismatch: source.json expects ${sourceMeta.sha256}, actual ${actualSha}\n`,
  );
  process.exit(1);
}

const ast = await openapiTS(pathToFileURL(openApiPath), {
  alphabetize: true,
  immutable: true,
  exportType: true,
});

const header = [
  '/*',
  ' * AUTO-GENERATED FILE - DO NOT EDIT DIRECTLY.',
  ` * Source: ${sourceMeta.repo}@${sourceMeta.commit}:${sourceMeta.path}`,
  ` * SHA-256: ${sourceMeta.sha256}`,
  ' * Generator: tools/gen-openapi-types.ts (openapi-typescript)',
  ' */',
  '',
].join('\n');

const rendered = `${header}${astToString(ast)}`;

if (checkMode) {
  let existing = '';
  try {
    existing = readFileSync(outPath, 'utf8');
  } catch {
    process.stderr.write(`Missing generated file: ${outPath}\n`);
    process.exit(1);
  }
  if (existing !== rendered) {
    process.stderr.write(
      `OpenAPI generated types drift detected in ${outPath}. Run \`pnpm gen:openapi-types\`.\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `OK: OpenAPI types match ${sourceMeta.repo}@${sourceMeta.commit.slice(0, 7)} (${sourceMeta.sha256.slice(0, 12)}...)\n`,
  );
} else {
  writeFileSync(outPath, rendered, 'utf8');
  process.stdout.write(`Wrote ${outPath} (${String(rendered.length)} bytes)\n`);
}
