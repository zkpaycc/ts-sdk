import { spawnSync } from 'node:child_process';

const UNIX_HOME = '(^|[^[:alnum:]_.-])/(Users|home)/[[:alnum:]._-]+/';
const WINDOWS_HOME = String.raw`[A-Za-z]:\\+Users\\+[[:alnum:]._ -]+\\`;

export function findHomePaths(rootDir: string): readonly string[] {
  const { status, stdout, stderr } = spawnSync(
    'git',
    ['grep', '--null', '-nIE', '-e', UNIX_HOME, '-e', WINDOWS_HOME],
    { cwd: rootDir, encoding: 'utf8' },
  );
  const foundNothing = status === 1 && stderr === '';
  if (status !== 0 && !foundNothing) throw new Error(`git grep failed: ${stderr}`);
  return [...stdout.matchAll(/^([^\0\n]+)\0(\d+)\0/gm)].map(
    ([, file = '', line = '']) => `${file}:${line}`,
  );
}

if (import.meta.main) {
  const found = findHomePaths(process.cwd());
  for (const place of found) {
    console.error(`FAIL ${place}: names a path in somebody's home directory`);
  }
  if (found.length > 0) process.exitCode = 1;
  else console.log("OK: no tracked file names a path in somebody's home directory");
}
