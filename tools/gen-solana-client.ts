import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderVisitor } from '@codama/renderers-js';
import { createFromRoot, type RootNode } from 'codama';

const SOLANA_DIR = path.resolve(import.meta.dirname, '..', 'packages', 'chains', 'src', 'solana');
const IDL = path.join(SOLANA_DIR, 'idl', 'zkpay.json');
const CLIENT_DIR = path.join(SOLANA_DIR, 'generated');

const OPTIONAL_ADDRESS = 'instructionConfig?.programAddress ?? config.programAddress,';
const DEFAULT_ADDRESS =
  'instructionConfig?.programAddress ?? config.programAddress ?? ZKPAY_PROGRAM_ADDRESS,';

/** The renderer passes an address that can be undefined, which `exactOptionalPropertyTypes` refuses. */
function nameDefaultAddress(programFile: string): void {
  const source = readFileSync(programFile, 'utf8');
  if (!source.includes(OPTIONAL_ADDRESS)) {
    throw new Error(
      `${programFile} has no "${OPTIONAL_ADDRESS}". Remove the patch in this tool if the client type-checks without it.`,
    );
  }
  writeFileSync(programFile, source.replaceAll(OPTIONAL_ADDRESS, DEFAULT_ADDRESS));
}

async function renderClient(targetDir: string): Promise<void> {
  const codama = createFromRoot(JSON.parse(readFileSync(IDL, 'utf8')) as RootNode);
  await codama.accept(
    renderVisitor(path.dirname(targetDir), {
      generatedFolder: path.basename(targetDir),
      deleteFolderBeforeRendering: true,
      syncPackageJson: false,
      formatCode: true,
      erasableSyntax: true,
      importExtension: 'js',
      kitImportStrategy: 'rootOnly',
    }),
  );
  nameDefaultAddress(path.join(targetDir, 'programs', 'zkpay.ts'));
}

function readFiles(dir: string): ReadonlyMap<string, string> {
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  return new Map(
    entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .map((file) => [path.relative(dir, file), readFileSync(file, 'utf8')]),
  );
}

async function findOutdatedFiles(): Promise<string[]> {
  const workDir = mkdtempSync(path.join(tmpdir(), 'zkpay-solana-client-'));
  try {
    const freshDir = path.join(workDir, 'generated');
    await renderClient(freshDir);
    const fresh = readFiles(freshDir);
    const committed = readFiles(CLIENT_DIR);
    const names = new Set([...fresh.keys(), ...committed.keys()]);
    return [...names].filter((name) => fresh.get(name) !== committed.get(name));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

if (process.argv.includes('--check')) {
  const outdated = await findOutdatedFiles();
  if (outdated.length > 0) {
    throw new Error(`Run pnpm gen:solana-client. These files are out of date:\n${outdated.join('\n')}`);
  }
  console.log('OK: the Solana client matches its IDL');
} else {
  await renderClient(CLIENT_DIR);
  console.log('Wrote the Solana client');
}
