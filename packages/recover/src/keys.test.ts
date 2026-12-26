import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FUNDED_WALLET } from '../../sdk/test/evm/anvil.js';
import { createJumpingClock } from '../test/io.js';
import { makeSolanaWallet } from '../test/solana-wallet.js';
import { parseKey as parseEvmKey } from './families/eip155/key.js';
import { parseKey as parseSolanaKey } from './families/solana/key.js';
import { parseKey as parseSuiKey } from './families/sui/key.js';
import type { Io } from './io.js';
import { parseKeySource, readSecret } from './keys.js';

const SOLANA_WALLET = makeSolanaWallet();

describe('parseKeySource', () => {
  it.each([
    ['prompt', { kind: 'prompt' }],
    ['file:/home/me/key.json', { kind: 'file', path: '/home/me/key.json' }],
    ['env:SWEEPER_KEY', { kind: 'env', name: 'SWEEPER_KEY' }],
  ])('reads %s', (text, source) => {
    expect(parseKeySource(text)).toEqual(source);
  });

  it.each([
    FUNDED_WALLET.key,
    FUNDED_WALLET.key.slice(2),
    ` ${FUNDED_WALLET.key}\n`,
    Ed25519Keypair.generate().getSecretKey(),
    SOLANA_WALLET.key,
    '5Kd3NBUAdUnhyzenEwVLy9pBKxSwXvE9FMPyR4UKZvpe6E3AgLr',
  ])('refuses the key itself', (key) => {
    expect(() => parseKeySource(key)).toThrow(/^Never put a key on the command line/);
  });

  it.each(['', 'file:', 'env:', 'env:NOT A NAME', 'keychain:zkpay', 'key.json'])(
    'refuses %j',
    (text) => {
      expect(() => parseKeySource(text)).toThrow('must be file:<path>, env:<VAR> or prompt');
    },
  );
});

describe('readSecret', () => {
  let directory: string;
  const io = (more: Partial<Io>): Io => ({
    ...{ stdout: () => undefined, stderr: () => undefined, env: {} },
    ...{ ask: undefined, askSecret: undefined, clock: createJumpingClock() },
    ...more,
  });

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'zkpay-recover-'));
  });
  afterEach(() => rm(directory, { recursive: true }));

  it('reads a file, a variable or what the person types, without the white space around it', async () => {
    const file = path.join(directory, 'key');
    await writeFile(file, 'from the file\n');
    const everywhere = io({
      env: { KEY: ' from the variable ' },
      askSecret: () => Promise.resolve('typed'),
    });

    const secrets = await Promise.all([
      readSecret({ kind: 'file', path: file }, everywhere),
      readSecret({ kind: 'env', name: 'KEY' }, everywhere),
      readSecret({ kind: 'prompt' }, everywhere),
    ]);

    expect(secrets).toEqual(['from the file', 'from the variable', 'typed']);
  });

  it('says why a file cannot be read, and not which one', async () => {
    const missing = path.join(directory, 'missing');
    await expect(readSecret({ kind: 'file', path: missing }, io({}))).rejects.toThrow(
      /^The key file could not be read \(ENOENT\)$/,
    );
  });

  it('cannot ask when nobody is at the terminal', async () => {
    await expect(readSecret({ kind: 'prompt' }, io({}))).rejects.toThrow('needs a terminal');
  });

  it('refuses an empty key', async () => {
    const askSecret = () => Promise.resolve(' ');
    await expect(readSecret({ kind: 'env', name: 'KEY' }, io({}))).rejects.toThrow('is not set');
    await expect(readSecret({ kind: 'prompt' }, io({ askSecret }))).rejects.toThrow(
      'No key was typed',
    );
  });
});

describe('parseKey', () => {
  it('takes an EVM key with and without 0x', () => {
    const { address, key } = FUNDED_WALLET;
    expect(parseEvmKey(key).address).toBe(address);
    expect(parseEvmKey(key.slice(2)).address).toBe(address);
  });

  it('takes the file that solana-keygen writes', async () => {
    const { address, key } = SOLANA_WALLET;
    expect((await parseSolanaKey(key)).address).toBe(address);
  });

  it.each([Ed25519Keypair, Secp256k1Keypair, Secp256r1Keypair])(
    'takes a Sui key of every kind',
    (kind) => {
      const keypair = kind.generate();
      expect(parseSuiKey(keypair.getSecretKey()).toSuiAddress()).toBe(keypair.toSuiAddress());
    },
  );

  const wrongKeys = [
    'SECRET',
    `0x${'00'.repeat(32)}`,
    '[1,2,3]',
    JSON.stringify([...(JSON.parse(SOLANA_WALLET.key) as number[]).slice(0, 63), 256]),
    JSON.stringify((JSON.parse(SOLANA_WALLET.key) as number[]).toReversed()),
    'suiprivkey1SECRET',
  ];

  it.each<[string, (key: string) => unknown]>([
    ['EVM', parseEvmKey],
    ['Solana', parseSolanaKey],
    ['Sui', parseSuiKey],
  ])('refuses what is no %s key, without repeating it', async (_family, parseKey) => {
    for (const key of wrongKeys) {
      const refusal = Promise.resolve(key).then(parseKey);
      await expect(refusal).rejects.toMatchObject({ exitCode: 1 });
      await expect(refusal).rejects.not.toThrow(key);
    }
  });
});
