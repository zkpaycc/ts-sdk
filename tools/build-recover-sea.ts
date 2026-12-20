import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';

/**
 * Bundles `packages/recover/dist/cli.js` into a standalone CJS script and packages it as a
 * single-file Node 26 executable via `node --build-sea` (`SDK-12`, `D-31`).
 *
 * Usage:
 *   node tools/build-recover-sea.ts --out <output-binary-path>
 */
export async function buildRecoverSeaBinary(outPath: string): Promise<{
  readonly outputPath: string;
  readonly sha256: string;
  readonly sizeBytes: number;
}> {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const entryPath = path.join(rootDir, 'packages', 'recover', 'dist', 'cli.js');
  if (!fs.existsSync(entryPath)) {
    throw new Error(`Missing built CLI at ${entryPath}; run pnpm build first`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zkpay-recover-sea-'));
  try {
    const bundlePath = path.join(tmpDir, 'zkpay-recover.cjs');
    await esbuild({
      entryPoints: [entryPath],
      outfile: bundlePath,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node26',
      minify: true,
      banner: { js: '' },
    });

    const resolvedOut = path.resolve(outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

    const seaConfigPath = path.join(tmpDir, 'sea-config.json');
    const seaConfig = {
      main: bundlePath,
      output: resolvedOut,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    };
    fs.writeFileSync(seaConfigPath, `${JSON.stringify(seaConfig, null, 2)}\n`, 'utf8');

    execFileSync(process.execPath, ['--build-sea', seaConfigPath], {
      stdio: 'inherit',
    });

    // On macOS arm64, re-sign ad-hoc so the binary executes cleanly after SEA section injection
    if (process.platform === 'darwin') {
      execFileSync('codesign', ['--sign', '-', '--force', resolvedOut], { stdio: 'inherit' });
    }

    const bytes = fs.readFileSync(resolvedOut);
    const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    return {
      outputPath: resolvedOut,
      sha256,
      sizeBytes: bytes.length,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let outPath = path.resolve(
    process.cwd(),
    `dist-sea/zkpay-recover-${process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`,
  );
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out' && args[i + 1] !== undefined) {
      outPath = path.resolve(process.cwd(), args[i + 1] ?? '');
      i += 1;
    }
  }
  const res = await buildRecoverSeaBinary(outPath);
  console.log(`${res.sha256}  ${path.basename(res.outputPath)} (${String(res.sizeBytes)} bytes)`);
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === currentFile) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
