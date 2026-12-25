import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'tsdown';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SNAPSHOT_SHA256, SPEC_REF, getSchemeDeployment } from './index.js';

const packageDir = path.resolve(import.meta.dirname, '..');
const FACTORY = getSchemeDeployment('eip155:84532', 'eip155/1')?.anchor ?? '';
const OTHER_ADDRESS = '0x0000000000000000000000000000000000000bad';

describe('zkpay-registry verify', () => {
  let workDir: string;
  let built: string;
  let installed: string;

  beforeAll(async () => {
    workDir = await mkdtemp(path.join(tmpdir(), 'zkpay-registry-'));
    built = path.join(workDir, 'built');
    await build({ cwd: packageDir, outDir: path.join(built, 'dist'), logLevel: 'error' });
    for (const file of ['package.json', 'snapshot.json']) {
      await cp(path.join(packageDir, file), path.join(built, file));
    }
  });

  afterAll(() => rm(workDir, { recursive: true, force: true }));

  beforeEach(async () => {
    installed = await mkdtemp(path.join(workDir, 'installed-'));
    await cp(built, installed, { recursive: true });
  });

  const run = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [path.join(installed, 'dist', 'cli.js'), ...args],
      { cwd: installed, encoding: 'utf8' },
    );
    return { status, stdout, stderr };
  };

  const replaceIn = async (file: string, find: string, replacement: string) => {
    const text = await readFile(file, 'utf8');
    expect(text).toContain(find);
    await writeFile(file, text.replaceAll(find, replacement));
  };

  const findBundledData = async (): Promise<string> => {
    const dist = path.join(installed, 'dist');
    for (const name of await readdir(dist)) {
      const file = path.join(dist, name);
      if (name.endsWith('.js') && (await readFile(file, 'utf8')).includes(FACTORY)) return file;
    }
    throw new Error('No built file holds the registry data');
  };

  it('prints the version, the spec release and the hash on one line', () => {
    expect(run('verify')).toEqual({
      status: 0,
      stdout: expect.stringMatching(
        new RegExp(`^@zkpay/registry@\\S+ spec=${SPEC_REF.tag}@${SPEC_REF.commit} sha256=${SNAPSHOT_SHA256}\n$`),
      ) as string,
      stderr: '',
    });
  });

  it('fails when the data that the lookups read was changed', async () => {
    await replaceIn(await findBundledData(), FACTORY, OTHER_ADDRESS);
    const { status, stderr } = run('verify');
    expect({ status, stderr }).toEqual({
      status: 1,
      stderr: expect.stringContaining('FAIL the bundled registry data') as string,
    });
  });

  it('fails when snapshot.json was changed', async () => {
    await replaceIn(path.join(installed, 'snapshot.json'), FACTORY, OTHER_ADDRESS);
    const { status, stderr } = run('verify');
    expect({ status, stderr }).toEqual({
      status: 1,
      stderr: expect.stringContaining('FAIL snapshot.json') as string,
    });
  });

  it('accepts the hash that the project expects', async () => {
    await writeFile(path.join(installed, 'registry.sha256'), `${SNAPSHOT_SHA256.toUpperCase()}\n`);
    expect(run('verify', '--expect', 'registry.sha256').status).toBe(0);
  });

  it('fails when the project expects another hash', async () => {
    await writeFile(path.join(installed, 'registry.sha256'), `${'0'.repeat(64)}\n`);
    expect(run('verify', '--expect', 'registry.sha256').status).toBe(1);
  });

  it.each([
    ['no command', [], 'Usage: zkpay-registry verify'],
    ['another command', ['check'], 'Usage: zkpay-registry verify'],
    ['an unknown option', ['verify', '--exept', 'x'], '--exept'],
    ['a file that does not exist', ['verify', '--expect', 'missing.sha256'], 'missing.sha256'],
  ])('fails for %s', (_, args, message) => {
    const { status, stdout, stderr } = run(...args);
    expect({ status, stdout, stderr }).toEqual({
      status: 1,
      stdout: '',
      stderr: expect.stringContaining(message) as string,
    });
  });
});
