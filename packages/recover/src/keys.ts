import fs from 'node:fs';
import { decodeSuiPrivateKey, type Keypair } from '@mysten/sui/cryptography';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Secp256k1Keypair } from '@mysten/sui/keypairs/secp256k1';
import { Secp256r1Keypair } from '@mysten/sui/keypairs/secp256r1';
import { createKeyPairSignerFromBytes, type KeyPairSigner } from '@solana/kit';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { RECOVER_EXIT_CODES, RecoverCliError } from './exit-codes.js';

export type KeySource =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'env'; readonly varName: string }
  | { readonly kind: 'prompt' };

const RAW_HEX_KEY_RE = /^(?:0x)?[0-9a-fA-F]{64}$/;
const RAW_BASE58_KEY_RE = /^[1-9A-HJ-NP-Za-km-z]{43,96}$/;
const RAW_SUI_KEY_RE = /^suiprivkey1[0-9a-z]+$/;
const RAW_JSON_ARRAY_RE = /^\s*\[[\s\S]*\]\s*$/;

/**
 * Parses `--key <source>` strictly allowing ONLY `file:<path>`, `env:<VAR>`, or `prompt`
 * (`docs/06-sdk.md` "Rules"). Refuses any raw hex, base58, JSON array, or `suiprivkey1...` secret
 * passed on argv so keys never leak into shell history or `ps`.
 */
export function parseKeySource(spec: string): KeySource {
  const trimmed = spec.trim();

  if (
    RAW_HEX_KEY_RE.test(trimmed) ||
    RAW_SUI_KEY_RE.test(trimmed) ||
    RAW_JSON_ARRAY_RE.test(trimmed) ||
    (!trimmed.includes(':') && trimmed !== 'prompt' && RAW_BASE58_KEY_RE.test(trimmed))
  ) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Refusing raw private key in command-line arguments (shell history and process listings leak argv). Pass --key file:<path>, --key env:<VAR>, or --key prompt instead.',
    );
  }

  if (trimmed === 'prompt') {
    return { kind: 'prompt' };
  }

  if (trimmed.startsWith('file:')) {
    const filePath = trimmed.slice('file:'.length);
    if (filePath.length === 0) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        'Key source file:<path> requires a non-empty file path',
      );
    }
    return { kind: 'file', path: filePath };
  }

  if (trimmed.startsWith('env:')) {
    const varName = trimmed.slice('env:'.length);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        `Invalid environment variable name in --key env:${varName}`,
      );
    }
    return { kind: 'env', varName };
  }

  throw new RecoverCliError(
    RECOVER_EXIT_CODES.USAGE,
    'Invalid --key source. Use file:<path>, env:<VAR>, or prompt (never pass raw keys in argv).',
  );
}

/**
 * Reads a hidden secret from an interactive TTY without echoing characters.
 */
async function readHiddenPrompt(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Cannot use --key prompt when stdin is not a TTY; use --key file:<path> or --key env:<VAR>',
    );
  }

  process.stderr.write(label);
  const stdin = process.stdin;
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');

  return await new Promise<string>((resolve, reject) => {
    let value = '';
    const onData = (chunk: string): void => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup();
          reject(new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Aborted key prompt'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          process.stderr.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };
    const cleanup = (): void => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };
    stdin.on('data', onData);
  });
}

export interface LoadSecretOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly promptSecret?: (label: string) => Promise<string>;
}

/** Loads raw secret text from a validated `KeySource` without ever printing the secret. */
export async function loadSecretFromSource(
  source: KeySource,
  opts: LoadSecretOptions = {},
): Promise<string> {
  if (source.kind === 'file') {
    try {
      return fs.readFileSync(source.path, 'utf8').trim();
    } catch (err) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        `Failed to read key file "${source.path}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (source.kind === 'env') {
    const envMap = opts.env ?? process.env;
    const val = envMap[source.varName];
    if (val === undefined || val.trim().length === 0) {
      throw new RecoverCliError(
        RECOVER_EXIT_CODES.USAGE,
        `Environment variable "${source.varName}" is unset or empty`,
      );
    }
    return val.trim();
  }

  const promptFn = opts.promptSecret ?? readHiddenPrompt;
  const val = (await promptFn('Enter signing key (hidden): ')).trim();
  if (val.length === 0) {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Empty key entered at prompt');
  }
  return val;
}

/** Parses an `eip155` 32-byte hex private key (`0x` optional) into a `viem` account. */
export function parseEip155Key(rawSecret: string): PrivateKeyAccount {
  const clean = rawSecret.trim();
  if (!RAW_HEX_KEY_RE.test(clean)) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Invalid eip155 key format: expected a 32-byte hex private key (64 hex chars, optional 0x prefix)',
    );
  }
  const normalized = (clean.startsWith('0x') ? clean : `0x${clean}`) as `0x${string}`;
  try {
    return privateKeyToAccount(normalized);
  } catch {
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Invalid secp256k1 private key for eip155');
  }
}

/** Parses a `solana-keygen` JSON array of 64 bytes into a `@solana/kit` `KeyPairSigner`. */
export async function parseSolanaKey(rawSecret: string): Promise<KeyPairSigner> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawSecret.trim()) as unknown;
  } catch {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Invalid solana key format: expected a solana-keygen JSON array of 64 bytes',
    );
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 64 ||
    !parsed.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255)
  ) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Invalid solana key format: expected a JSON array of exactly 64 integers in [0, 255]',
    );
  }
  const bytes = Uint8Array.from(parsed as number[]);
  try {
    return await createKeyPairSignerFromBytes(bytes);
  } catch {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Invalid Ed25519 keypair bytes for solana',
    );
  }
}

/** Parses a `sui keytool export` Bech32 `suiprivkey1...` secret into a `@mysten/sui` `Keypair`. */
export function parseSuiKey(rawSecret: string): Keypair {
  const trimmed = rawSecret.trim();
  if (!RAW_SUI_KEY_RE.test(trimmed)) {
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      'Invalid sui key format: expected a Bech32 suiprivkey1... string as printed by `sui keytool export`',
    );
  }
  try {
    const decoded = decodeSuiPrivateKey(trimmed);
    if (decoded.scheme === 'ED25519') {
      return Ed25519Keypair.fromSecretKey(decoded.secretKey);
    }
    if (decoded.scheme === 'Secp256k1') {
      return Secp256k1Keypair.fromSecretKey(decoded.secretKey);
    }
    if (decoded.scheme === 'Secp256r1') {
      return Secp256r1Keypair.fromSecretKey(decoded.secretKey);
    }
    throw new RecoverCliError(
      RECOVER_EXIT_CODES.USAGE,
      `Unsupported Sui key scheme "${decoded.scheme}"`,
    );
  } catch (err) {
    if (err instanceof RecoverCliError) throw err;
    throw new RecoverCliError(RECOVER_EXIT_CODES.USAGE, 'Failed to decode suiprivkey1... key');
  }
}
