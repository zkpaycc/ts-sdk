import { readFile } from 'node:fs/promises';
import { usageError } from './errors.js';
import type { Io } from './io.js';

export type KeySource =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'prompt' };

const RAW_KEYS = [
  /^(?:0x)?[0-9a-f]{64}$/i,
  /^[1-9A-HJ-NP-Za-km-z]{43,96}$/,
  /^suiprivkey1/,
  /^\s*\[/,
];

/** Takes only the place of a key, because other programs can read the arguments of this one. */
export function parseKeySource(text: string): KeySource {
  const source = text.trim();
  if (source === 'prompt') return { kind: 'prompt' };
  if (RAW_KEYS.some((shape) => shape.test(source))) {
    throw usageError(
      'Never put a key on the command line: the shell history and the process list keep it. Pass --key file:<path>, --key env:<VAR> or --key prompt.',
    );
  }
  const [, kind, place = ''] = /^(file|env):(.*)$/s.exec(source) ?? [];
  if (kind === 'file' && place !== '') return { kind, path: place };
  if (kind === 'env' && /^[a-z_]\w*$/i.test(place)) return { kind, name: place };
  throw usageError('Option --key must be file:<path>, env:<VAR> or prompt');
}

async function readKeyFile(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (err: unknown) {
    const { code } = err as NodeJS.ErrnoException;
    throw usageError(`The key file could not be read${code === undefined ? '' : ` (${code})`}`);
  }
}

async function readSource(source: KeySource, { env, askSecret }: Io): Promise<string> {
  switch (source.kind) {
    case 'file':
      return await readKeyFile(source.path);
    case 'env':
      return env[source.name] ?? '';
    case 'prompt':
      if (askSecret === undefined) {
        throw usageError('--key prompt needs a terminal. Use --key file:<path> or --key env:<VAR>');
      }
      return await askSecret('Key (not shown): ');
  }
}

const EMPTY: Readonly<Record<KeySource['kind'], string>> = {
  file: 'The key file is empty',
  env: 'The environment variable that --key names is not set',
  prompt: 'No key was typed',
};

export async function readSecret(source: KeySource, io: Io): Promise<string> {
  const secret = (await readSource(source, io)).trim();
  if (secret === '') throw usageError(EMPTY[source.kind]);
  return secret;
}
