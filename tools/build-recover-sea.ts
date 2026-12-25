import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const CLI = path.resolve(import.meta.dirname, '..', 'packages', 'recover', 'dist', 'cli.js');

/** Puts `zkpay-recover` and Node into one executable file, which runs without an install. */
async function buildExecutable(output: string): Promise<void> {
  if (!existsSync(CLI)) throw new Error(`${CLI} is missing. Run pnpm build first.`);
  const workDir = mkdtempSync(path.join(tmpdir(), 'zkpay-recover-'));
  try {
    const main = path.join(workDir, 'zkpay-recover.cjs');
    await build({
      entryPoints: [CLI],
      outfile: main,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node26',
      minify: true,
    });
    const config = path.join(workDir, 'sea-config.json');
    writeFileSync(config, JSON.stringify({ main, output, disableExperimentalSEAWarning: true }));
    mkdirSync(path.dirname(output), { recursive: true });
    execFileSync(process.execPath, ['--build-sea', config], { stdio: 'inherit' });
    // macOS kills an arm64 program whose signature does not match, and the build changed the file.
    if (process.platform === 'darwin') {
      execFileSync('codesign', ['--sign', '-', '--force', output], { stdio: 'inherit' });
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (values.out === undefined) throw new Error('Usage: build-recover-sea.ts --out <file>');
const output = path.resolve(values.out);
await buildExecutable(output);
console.log(`${hash('sha256', readFileSync(output))}  ${path.basename(output)}`);
