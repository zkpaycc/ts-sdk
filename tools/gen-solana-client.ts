import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as codama from 'codama';
import { renderVisitor } from '@codama/renderers-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const DEFAULT_IDL_PATH = path.resolve(WORKSPACE_ROOT, 'packages/family-solana/idl/zkpay.json');
const GENERATED_DIR = path.resolve(WORKSPACE_ROOT, 'packages/family-solana/src/generated');

function walkFiles(rootDir: string, baseDir: string = rootDir): string[] {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, fullPath));
    }
  }
  return results.sort();
}

async function renderToDirectory(idlPath: string, targetDir: string): Promise<void> {
  const raw = JSON.parse(fs.readFileSync(idlPath, 'utf8')) as codama.RootNode;
  const tree = codama.createFromRoot(raw);
  const parentPkgDir = path.dirname(path.dirname(targetDir));
  const relGenerated = path.relative(parentPkgDir, targetDir);

  await tree.accept(
    renderVisitor(parentPkgDir, {
      generatedFolder: relGenerated,
      deleteFolderBeforeRendering: true,
      syncPackageJson: false,
      formatCode: true,
      erasableSyntax: true,
      importExtension: 'js',
      kitImportStrategy: 'rootOnly',
    }),
  );

  // @codama/renderers-js 2.9.1 emits `{ programAddress?: ... }` without `| undefined`
  // in instruction helpers while programs/zkpay.ts forwards `... ?? config.programAddress`.
  // Patch the generated program plugin helper deterministically so all 7 D-153 strict
  // TypeScript flags (including exactOptionalPropertyTypes: true) pass cleanly.
  const programPluginPath = path.join(targetDir, 'programs', 'zkpay.ts');
  if (fs.existsSync(programPluginPath)) {
    const src = fs.readFileSync(programPluginPath, 'utf8');
    const patched = src.replaceAll(
      'instructionConfig?.programAddress ?? config.programAddress,',
      'instructionConfig?.programAddress ?? config.programAddress ?? ZKPAY_PROGRAM_ADDRESS,',
    );
    fs.writeFileSync(programPluginPath, patched);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let idlPath = DEFAULT_IDL_PATH;
  let checkOnly = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === undefined) {
      continue;
    }
    if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--idl') {
      const next = args[i + 1];
      if (!next) {
        throw new Error('Missing value for --idl');
      }
      idlPath = path.resolve(process.cwd(), next);
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!fs.existsSync(idlPath)) {
    throw new Error(`Codama IDL not found at ${idlPath}`);
  }

  if (!checkOnly) {
    await renderToDirectory(idlPath, GENERATED_DIR);
    console.log(`Generated Codama Kit client into ${path.relative(WORKSPACE_ROOT, GENERATED_DIR)}`);
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-codama-check-'));
  try {
    const tmpGen = path.join(tmpRoot, 'src', 'generated');
    fs.mkdirSync(tmpGen, { recursive: true });
    await renderToDirectory(idlPath, tmpGen);

    const committedFiles = walkFiles(GENERATED_DIR);
    const freshFiles = walkFiles(tmpGen);
    const diffs: string[] = [];

    for (const rel of freshFiles) {
      if (!committedFiles.includes(rel)) {
        diffs.push(`missing in committed: ${rel}`);
      } else {
        const a = fs.readFileSync(path.join(GENERATED_DIR, rel), 'utf8');
        const b = fs.readFileSync(path.join(tmpGen, rel), 'utf8');
        if (a !== b) {
          diffs.push(`content differs: ${rel}`);
        }
      }
    }
    for (const rel of committedFiles) {
      if (!freshFiles.includes(rel)) {
        diffs.push(`extra in committed: ${rel}`);
      }
    }

    if (diffs.length > 0) {
      console.error('Codama generated client is out of date with packages/family-solana/idl/zkpay.json:');
      for (const diff of diffs) {
        console.error(`  - ${diff}`);
      }
      process.exitCode = 1;
      return;
    }

    console.log(
      `OK: ${String(committedFiles.length)} Codama generated files match ${path.basename(idlPath)} byte-for-byte.`,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

await main();
