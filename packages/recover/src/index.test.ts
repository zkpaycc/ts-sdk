import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  decodeId,
  digest,
  encodeId,
} from '@zkpay/core';
import {
  formatEip55Address,
  schemeConstants as evmSchemeConstants,
} from '@zkpay/family-evm';
import {
  BPF_LOADER_UPGRADEABLE_ID,
  TOKEN_2022_PROGRAM_ID,
  encodeSolanaAssetTerm,
  formatSolanaAddress,
  schemeConstants as solanaSchemeConstants,
} from '@zkpay/family-solana';
import { formatSuiAddress } from '@zkpay/family-sui';
import { PUBLIC_RPCS } from '@zkpay/registry/public-rpcs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECOVER_EXIT_CODES,
  SOLANA_NOT_DEPLOYED_MESSAGE,
  parseEip155Key,
  parseKeySource,
  parseSolanaKey,
  parseSuiKey,
  runRecoverCli,
} from './index.js';

const ANVIL0_KEY_HEX =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const EVM_DEST = new Uint8Array(20).fill(0x11);
const SOL_DEST = new Uint8Array(32).fill(0x22);
const SOL_PROGRAM = new Uint8Array(32).fill(0x33);
const SOL_GENESIS = new Uint8Array(32).fill(0x44);
const SUI_DEST = new Uint8Array(32).fill(0x55);
const SUI_REGISTRY = new Uint8Array(32).fill(0x66);

function makeValidEvmId(): string {
  return encodeId({
    family: FAMILY_CODES.eip155,
    scheme: 1,
    networkRef: new Uint8Array([0x21, 0x05]), // Base 8453
    anchor: evmSchemeConstants().factoryBytes,
    destination: EVM_DEST,
    nonce: new Uint8Array(16).fill(0xab),
    terms: [
      { tag: CORE_TERM_TAGS.amount, value: new Uint8Array([0x05, 0xf5, 0xe1, 0x00]) }, // 100_000_000
    ],
  });
}

function makeSolanaId(mint?: Uint8Array): string {
  const terms =
    mint !== undefined
      ? [{ tag: CORE_TERM_TAGS.asset, value: encodeSolanaAssetTerm('token-2022', formatSolanaAddress(mint)) }]
      : [];
  return encodeId({
    family: FAMILY_CODES.solana,
    scheme: 1,
    networkRef: SOL_GENESIS,
    anchor: SOL_PROGRAM,
    destination: SOL_DEST,
    nonce: new Uint8Array(16).fill(0xcd),
    terms,
  });
}

function makeSuiId(): string {
  return encodeId({
    family: FAMILY_CODES.sui,
    scheme: 1,
    networkRef: new Uint8Array([0x4c, 0x78, 0xad, 0xac]), // sui:testnet
    anchor: SUI_REGISTRY,
    destination: SUI_DEST,
    nonce: new Uint8Array(16).fill(0xef),
    terms: [],
  });
}

function makeCapturedIo(overrides?: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly promptSecret?: (label: string) => Promise<string>;
  readonly confirm?: (summary: string) => Promise<boolean>;
}) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (line: string) => { out.push(line); },
      stderr: (line: string) => { err.push(line); },
      ...(overrides ?? {}),
    },
  };
}

function u64Le(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

function sweptLogLine(id: string, mint: Uint8Array, merchant: bigint, fee: bigint): string {
  const fields = [
    new TextEncoder().encode('zkpay.swept'),
    new Uint8Array([1]),
    mint,
    digest(decodeId(id).payload),
    SOL_DEST,
    u64Le(merchant),
    u64Le(fee),
    new Uint8Array([0]),
  ];
  return `Program data: ${fields.map((field) => Buffer.from(field).toString('base64')).join(' ')}`;
}

function loadCommittedSolanaElf(): Uint8Array {
  const elfPath = path.resolve(
    import.meta.dirname,
    '../../family-solana/test/fixtures/zkpay.so',
  );
  return Uint8Array.from(fs.readFileSync(elfPath));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('zkpay-recover CLI (SDK-12, SDK-13, SDK-15)', () => {
  it('runs `show` offline with zero network calls across eip155, solana, and sui', async () => {
    const fetchSpy = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetchSpy);

    const evmId = makeValidEvmId();
    const cap = makeCapturedIo();
    const res = await runRecoverCli(['show', evmId, '--json'], cap.io);
    expect(res.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const parsed = JSON.parse(cap.out.join('\n')) as Record<string, unknown>;
    expect(parsed['scheme']).toBe('eip155/1');
    expect(parsed['network']).toBe('eip155:8453');
    expect(parsed['destination']).toBe(formatEip55Address(EVM_DEST));
    expect((parsed['offlineAnchor'] as Record<string, unknown>)['status']).toBe('verified');

    // Cross-check the worked example vector from docs/03-payment-id.md & 05-backend/webhooks.md
    const workedCap = makeCapturedIo();
    const workedRes = await runRecoverCli(
      [
        'show',
        'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c',
        '--json',
      ],
      workedCap.io,
    );
    expect(workedRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const workedJson = JSON.parse(workedCap.out.join('\n')) as Record<string, unknown>;
    expect(workedJson['digest']).toBe(
      '3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437',
    );
    expect(workedJson['ref']).toBe('7W301-Z651K');

    const solCap = makeCapturedIo();
    const solRes = await runRecoverCli(['show', makeSolanaId(), '--json'], solCap.io);
    expect(solRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const solJson = JSON.parse(solCap.out.join('\n')) as Record<string, unknown>;
    expect(solJson['scheme']).toBe('solana/1');
    expect((solJson['offlineAnchor'] as Record<string, unknown>)['reason']).toBe('no-reader');

    const suiCap = makeCapturedIo();
    const suiRes = await runRecoverCli(['show', makeSuiId(), '--json'], suiCap.io);
    expect(suiRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const suiJson = JSON.parse(suiCap.out.join('\n')) as Record<string, unknown>;
    expect(suiJson['scheme']).toBe('sui/1');
    expect(suiJson['network']).toBe('sui:testnet');
    expect(suiJson['destination']).toBe(formatSuiAddress(SUI_DEST));

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns exit code 2 for invalid IDs and exit code 3 for unsupported/tampered anchors', async () => {
    const badCap = makeCapturedIo();
    const badRes = await runRecoverCli(['show', 'not-a-valid-zkpay-id'], badCap.io);
    expect(badRes.exitCode).toBe(RECOVER_EXIT_CODES.INVALID_ID);

    const tamperedAnchor = evmSchemeConstants().factoryBytes.slice();
    tamperedAnchor[19] = (tamperedAnchor[19] ?? 0) ^ 0x01;
    const badAnchorId = encodeId({
      family: FAMILY_CODES.eip155,
      scheme: 1,
      networkRef: new Uint8Array([0x21, 0x05]),
      anchor: tamperedAnchor,
      destination: EVM_DEST,
      nonce: new Uint8Array(16).fill(0x01),
      terms: [],
    });
    const addrCap = makeCapturedIo();
    const addrRes = await runRecoverCli(['address', badAnchorId], addrCap.io);
    expect(addrRes.exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
  });

  it('prints keyless public RPC suggestions when --rpc is missing and has zero zkpay hosts anywhere', async () => {
    // 1. Check PUBLIC_RPCS contains zero zkpay hosts
    for (const [caip2, urls] of Object.entries(PUBLIC_RPCS)) {
      for (const u of urls) {
        const host = new URL(u).hostname.toLowerCase();
        expect(host, `PUBLIC_RPCS[${caip2}] must never contain zkpay host`).not.toContain('zkpay');
      }
    }

    // 2. Check packages/recover/src contains zero zkpay server URLs
    const srcRoot = path.resolve(import.meta.dirname);
    const walk = (dir: string): string[] => {
      const files: string[] = [];
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) files.push(...walk(full));
        else if (ent.name.endsWith('.ts') && !ent.name.endsWith('.test.ts')) files.push(full);
      }
      return files;
    };
    for (const f of walk(srcRoot)) {
      const content = fs.readFileSync(f, 'utf8');
      expect(content).not.toMatch(/https?:\/\/[^/\s]*zkpay\.cc/i);
    }

    // 3. Missing --rpc prints suggestions for Base and Sui Testnet without picking one silently
    const cap = makeCapturedIo();
    const res = await runRecoverCli(['balances', makeValidEvmId()], cap.io);
    expect(res.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(cap.err.join('\n')).toContain('--rpc');
    expect(cap.err.join('\n')).toContain('Keyless public RPC suggestions');

    const suiCap = makeCapturedIo();
    const suiRes = await runRecoverCli(['address', makeSuiId()], suiCap.io);
    expect(suiRes.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(suiCap.err.join('\n')).toContain('--rpc');
  });

  it.each([
    ['a username and password', 'https://user:SECRET123@rpc.example.test'],
    ['a username only', 'https://SECRET123@rpc.example.test'],
    ['a port that is not valid', 'https://rpc.example.test:99999/SECRET123'],
    ['no http scheme', 'user:SECRET123@rpc.example.test'],
  ])('refuses an RPC URL with %s and does not repeat it', async (_case, url) => {
    const rpcArgs = [
      ['--rpc', url],
      ['--rpc', 'https://rpc.example.test', '--history-rpc', url],
    ];
    for (const id of [makeValidEvmId(), makeSuiId()]) {
      for (const args of rpcArgs) {
        const cap = makeCapturedIo();
        const res = await runRecoverCli(['balances', id, ...args], cap.io);

        const output = [...cap.out, ...cap.err].join('\n');
        expect(res.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
        expect(output).toContain(`${args.at(-2) ?? ''} must be an http:// or https:// URL`);
        expect(output).not.toContain('SECRET123');
      }
    }
  });

  it('refuses an empty --history-rpc instead of using the public default', async () => {
    const cap = makeCapturedIo();
    const res = await runRecoverCli(
      ['balances', makeSuiId(), '--rpc', 'https://rpc.example.test', '--history-rpc', ''],
      cap.io,
    );

    expect(res.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(cap.err.join('\n')).toContain('--history-rpc must be an http:// or https:// URL');
  });

  it('strictly refuses raw private keys in argv and parses file:/env:/prompt key formats without printing secrets', async () => {
    const suiKp = Ed25519Keypair.generate();
    const suiSecret = suiKp.getSecretKey();
    const solBytes = Array.from({ length: 64 }, (_, i) => (i === 0 ? 7 : i + 1));

    // Refuses raw secrets in argv
    for (const rawArg of [
      ANVIL0_KEY_HEX,
      ANVIL0_KEY_HEX.slice(2),
      suiSecret,
      JSON.stringify(solBytes),
      '5Kd3NBUAdUnhyzenEwVLy9pBKxSwXvE9FMPyR4UKZvpe6E3AgLr',
    ]) {
      expect(() => parseKeySource(rawArg)).toThrow(/Refusing raw private key/);
    }

    // Also via CLI invocation: raw hex key fails with USAGE and never echoes secret
    const leakCap = makeCapturedIo();
    const leakRes = await runRecoverCli(
      ['deploy-anchors', makeValidEvmId(), '--rpc', 'http://127.0.0.1:8545', '--key', ANVIL0_KEY_HEX],
      leakCap.io,
    );
    expect(leakRes.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(leakCap.out.join('\n') + leakCap.err.join('\n')).not.toContain(ANVIL0_KEY_HEX.slice(2));

    // Parses valid eip155, solana, and sui key formats
    const evmAcct = parseEip155Key(ANVIL0_KEY_HEX);
    expect(evmAcct.address).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');

    const parsedSui = parseSuiKey(suiSecret);
    expect(parsedSui.toSuiAddress()).toBe(suiKp.toSuiAddress());

    // Valid Ed25519 64-byte Solana keypair generated via WebCrypto
    const cryptoPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    if (!('privateKey' in cryptoPair)) {
      throw new Error('Expected Ed25519 CryptoKeyPair');
    }
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', cryptoPair.privateKey));
    const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', cryptoPair.publicKey));
    const sol64 = new Uint8Array(64);
    sol64.set(pkcs8.subarray(pkcs8.length - 32), 0);
    sol64.set(rawPub, 32);
    const solSigner = await parseSolanaKey(JSON.stringify(Array.from(sol64)));
    expect(solSigner.address.length).toBeGreaterThan(30);

    // file: source loads cleanly
    const tmpFile = path.join(os.tmpdir(), `zkpay-test-key-${String(Date.now())}`);
    fs.writeFileSync(tmpFile, ANVIL0_KEY_HEX, 'utf8');
    try {
      expect(parseKeySource(`file:${tmpFile}`)).toEqual({ kind: 'file', path: tmpFile });
      expect(parseKeySource('env:MY_KEY')).toEqual({ kind: 'env', varName: 'MY_KEY' });
      expect(parseKeySource('prompt')).toEqual({ kind: 'prompt' });
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }
  });

  it('prints clear D-112 message on Solana deploy-anchors and not-deployed, and reports upgradeable programs', async () => {
    // 1. deploy-anchors on Solana prints D-112 message and sends nothing
    const dCap = makeCapturedIo();
    const dRes = await runRecoverCli(
      ['deploy-anchors', makeSolanaId(), '--rpc', 'http://127.0.0.1:8899', '--key', 'env:SOL_KEY'],
      dCap.io,
    );
    expect(dRes.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(dCap.err.join('\n')).toContain('D-112');

    // 2. Program not deployed -> exit 3 with D-112 message
    const genesisB58 = formatSolanaAddress(SOL_GENESIS);
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      const req = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { method: string; id: number };
      if (req.method === 'getGenesisHash') {
        return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: genesisB58 })));
      }
      if (req.method === 'getAccountInfo') {
        return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { value: null } })));
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: null })));
    });
    const notDepCap = makeCapturedIo();
    const notDepRes = await runRecoverCli(
      ['address', makeSolanaId(), '--rpc', 'http://127.0.0.1:8899'],
      notDepCap.io,
    );
    expect(notDepRes.exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(notDepCap.err.join('\n')).toContain('D-112');

    // 3. Upgradeable program (authority byte = 1) -> exit 3 with `upgradeable`
    const programDataAddr = formatSolanaAddress(new Uint8Array(32).fill(0x99));
    const progAccountBytes = new Uint8Array(36);
    new DataView(progAccountBytes.buffer).setUint32(0, 2, true); // UpgradeableLoaderState::Program
    progAccountBytes.set(new Uint8Array(32).fill(0x99), 4);

    const progDataBytes = new Uint8Array(45 + 64);
    new DataView(progDataBytes.buffer).setUint32(0, 3, true); // ProgramData
    progDataBytes[12] = 1; // Some(authority) -> upgradeable!

    const programAddr = formatSolanaAddress(SOL_PROGRAM);
    const ataData = new Uint8Array(165);
    new DataView(ataData.buffer).setBigUint64(64, 1_000_000n, true);
    ataData[108] = 1; // AccountState::Initialized

    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      const req = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { method: string; params: unknown[]; id: number };
      if (req.method === 'getGenesisHash') {
        return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: genesisB58 })));
      }
      if (req.method === 'getAccountInfo') {
        const acct = String(req.params[0]);
        if (acct === programAddr || acct === programDataAddr) {
          const data = acct === programDataAddr ? progDataBytes : progAccountBytes;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: req.id,
                result: {
                  value: {
                    lamports: 1_000_000,
                    owner: BPF_LOADER_UPGRADEABLE_ID,
                    executable: acct === programAddr,
                    data: [Buffer.from(data).toString('base64'), 'base64'],
                  },
                },
              }),
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: {
                value: {
                  lamports: 2_039_280,
                  owner: TOKEN_2022_PROGRAM_ID,
                  executable: false,
                  data: [Buffer.from(ataData).toString('base64'), 'base64'],
                },
              },
            }),
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: null })));
    });

    const upgCap = makeCapturedIo();
    const upgRes = await runRecoverCli(
      ['address', makeSolanaId(), '--rpc', 'http://127.0.0.1:8899'],
      upgCap.io,
    );
    expect(upgRes.exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(upgCap.err.join('\n')).toContain('upgradeable');
    expect(SOLANA_NOT_DEPLOYED_MESSAGE).toContain('D-112');
  });

  it('produces a simulated base64 v0 Solana sweep transaction with --print-unsigned for a frozen program', async () => {
    const elfBytes = loadCommittedSolanaElf();
    expect(elfBytes.length).toBe(solanaSchemeConstants().elfLength);

    const mint = new Uint8Array(32).fill(0xaa);
    const solId = makeSolanaId(mint);
    const sweptLogs = [
      sweptLogLine(solId, new Uint8Array(32), 1_990_000n, 10_000n),
      sweptLogLine(solId, mint, 995_000n, 5_000n),
    ];

    const genesisB58 = formatSolanaAddress(SOL_GENESIS);
    const programDataAddr = formatSolanaAddress(new Uint8Array(32).fill(0x98));
    const progAccountBytes = new Uint8Array(36);
    new DataView(progAccountBytes.buffer).setUint32(0, 2, true);
    progAccountBytes.set(new Uint8Array(32).fill(0x98), 4);

    const progDataBytes = new Uint8Array(45 + elfBytes.length);
    new DataView(progDataBytes.buffer).setUint32(0, 3, true); // ProgramData
    progDataBytes[12] = 0; // None (frozen!)
    progDataBytes.set(elfBytes, 45);

    const programAddr = formatSolanaAddress(SOL_PROGRAM);
    const ataData = new Uint8Array(165);
    new DataView(ataData.buffer).setBigUint64(64, 1_000_000n, true);
    ataData[108] = 1; // AccountState::Initialized

    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      const req = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { method: string; params: unknown[]; id: number };
      if (req.method === 'getGenesisHash') {
        return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: genesisB58 })));
      }
      if (req.method === 'getAccountInfo') {
        const acct = String(req.params[0]);
        if (acct === programAddr || acct === programDataAddr) {
          const data = acct === programDataAddr ? progDataBytes : progAccountBytes;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                jsonrpc: '2.0',
                id: req.id,
                result: {
                  value: {
                    lamports: 1_000_000,
                    owner: BPF_LOADER_UPGRADEABLE_ID,
                    executable: acct === programAddr,
                    data: [Buffer.from(data).toString('base64'), 'base64'],
                  },
                },
              }),
            ),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: {
                value: {
                  lamports: 2_039_280,
                  owner: TOKEN_2022_PROGRAM_ID,
                  executable: false,
                  data: [Buffer.from(ataData).toString('base64'), 'base64'],
                },
              },
            }),
          ),
        );
      }
      if (req.method === 'getBalance') {
        return Promise.resolve(
          new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { value: 2_000_000 } })),
        );
      }
      if (req.method === 'getTokenAccountBalance') {
        return Promise.resolve(
          new Response(
            JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { value: { amount: '1000000' } } }),
          ),
        );
      }
      if (req.method === 'getLatestBlockhash') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: {
                value: {
                  blockhash: '11111111111111111111111111111111',
                  lastValidBlockHeight: 999999,
                },
              },
            }),
          ),
        );
      }
      if (req.method === 'simulateTransaction') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id,
              result: { value: { err: null, logs: sweptLogs, unitsConsumed: 12000 } },
            }),
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: null })));
    });

    const cap = makeCapturedIo();
    const res = await runRecoverCli(
      ['sweep', solId, '--rpc', 'http://127.0.0.1:8899', '--print-unsigned', '--json'],
      cap.io,
    );
    expect(res.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const parsed = JSON.parse(cap.out.join('\n')) as {
      family: string;
      unsignedBase64: string;
      assets: Array<{ amount: string; merchant: string; fee: string }>;
    };
    expect(parsed.family).toBe('solana');
    expect(typeof parsed.unsignedBase64).toBe('string');
    expect(Buffer.from(parsed.unsignedBase64, 'base64').length).toBeGreaterThan(64);
    // Native SOL (2_000_000 -> fee 10_000, merchant 1_990_000) + Token-2022 mint (1_000_000 -> fee 5_000, merchant 995_000)
    expect(parsed.assets).toHaveLength(2);
    expect(parsed.assets[0]).toMatchObject({
      amount: '2000000',
      merchant: '1990000',
      fee: '10000',
    });
    expect(parsed.assets[1]).toMatchObject({
      amount: '1000000',
      merchant: '995000',
      fee: '5000',
    });
  });

  it('reports code-mismatch with exit 3 for a Sui package with one changed module byte', async () => {
    const pkgId =
      '0x0000000000000000000000000000000000000000000000000000000000abcdef';
    const suiGenSrc = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../family-sui/src/schemes/sui-1.gen.ts'),
      'utf8',
    );
    const modMatch = /modulesBase64:\s*Object\.freeze\(\[\s*["']([^"']+)["']/.exec(suiGenSrc);
    if (modMatch?.[1] === undefined) throw new Error('Missing sui module fixture');
    const tamperedBytes = Uint8Array.from(Buffer.from(modMatch[1], 'base64'));
    tamperedBytes[tamperedBytes.length - 1] = (tamperedBytes[tamperedBytes.length - 1] ?? 0) ^ 0x01;
    const tamperedB64 = Buffer.from(tamperedBytes).toString('base64');

    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => {
      const req = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { query?: string };
      const q = req.query ?? '';
      if (q.includes('chainIdentifier')) {
        return Promise.resolve(new Response(JSON.stringify({ data: { chainIdentifier: '4c78adac' } })));
      }
      if (q.includes('asMovePackage')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              data: {
                object: {
                  address: pkgId,
                  asMovePackage: {
                    address: pkgId,
                    linkage: [],
                    modules: { nodes: [{ name: 'deposit', bytes: tamperedB64 }] },
                  },
                  previousTransaction: {
                    kind: {
                      commands: {
                        pageInfo: { hasNextPage: false },
                        nodes: [
                          { __typename: 'PublishCommand' },
                          {
                            __typename: 'MoveCallCommand',
                            function: {
                              fullyQualifiedName: `0x${'2'.padStart(64, '0')}::package::make_immutable`,
                            },
                            arguments: [{ cmd: 0 }],
                          },
                        ],
                      },
                    },
                  },
                },
              },
            }),
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              object: {
                address: formatSuiAddress(SUI_REGISTRY),
                owner: { __typename: 'Shared' },
                asMoveObject: { contents: { type: { repr: `${pkgId}::deposit::Registry` } } },
              },
            },
          }),
        ),
      );
    });

    const cap = makeCapturedIo();
    const res = await runRecoverCli(
      ['address', makeSuiId(), '--rpc', 'http://127.0.0.1:9000/graphql'],
      cap.io,
    );
    expect(res.exitCode).toBe(RECOVER_EXIT_CODES.ANCHOR_UNSUPPORTED);
    expect(cap.err.join('\n')).toContain('code-mismatch');
  });

  it('show succeeds offline on huge uint64 quoteExpiry, unknown families, must-understand terms, and checkout URLs', async () => {
    // 1. Huge 8-byte uint64 quoteExpiry (2^64 - 1) + must-understand term 0xff
    const hugeExpiryId = encodeId({
      family: FAMILY_CODES.eip155,
      scheme: 1,
      networkRef: new Uint8Array([0x21, 0x05]),
      anchor: evmSchemeConstants().factoryBytes,
      destination: new Uint8Array(20).fill(0x22),
      nonce: new Uint8Array(16).fill(0x33),
      terms: [
        { tag: CORE_TERM_TAGS.quoteExpiry, value: new Uint8Array(8).fill(0xff) },
        { tag: 0xff, value: new Uint8Array([0x01]) },
      ],
    });
    const hugeCap = makeCapturedIo();
    const hugeRes = await runRecoverCli(
      ['show', `https://pay.zkpay.cc/p/${hugeExpiryId}`, '--json'],
      hugeCap.io,
    );
    expect(hugeRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const parsedShow = JSON.parse(hugeCap.out.join('\n')) as {
      payable: boolean;
      terms: { quoteExpiry: string | null; quoteExpirySeconds: string | null };
      unknownTerms: Array<{ tag: number; mustUnderstand: boolean }>;
    };
    expect(parsedShow.payable).toBe(false);
    expect(parsedShow.terms.quoteExpiry).toBeNull();
    expect(parsedShow.terms.quoteExpirySeconds).toBe('18446744073709551615');
    expect(parsedShow.unknownTerms).toEqual([{ tag: 255, valueHex: '0x01', mustUnderstand: true }]);

    // 2. Must-understand unknown term 0xff does NOT block address derivation / recovery (SPEC.md §3.1)
    const addrCap = makeCapturedIo();
    const addrRes = await runRecoverCli(['address', hugeExpiryId, '--json'], addrCap.io);
    expect(addrRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);

    // 3. Unknown escaped family 0x0100 works offline in show (SPEC.md §1)
    const unknownFamId = encodeId({
      family: 0x0100,
      scheme: 1,
      networkRef: new Uint8Array([0x01]),
      anchor: new Uint8Array(20).fill(0xaa),
      destination: new Uint8Array(20).fill(0xbb),
      nonce: new Uint8Array(16).fill(0x44),
    });
    const unkCap = makeCapturedIo();
    const unkRes = await runRecoverCli(['show', unknownFamId, '--json'], unkCap.io);
    expect(unkRes.exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const unkData = JSON.parse(unkCap.out.join('\n')) as { familyKnown: boolean; familyCode: number };
    expect(unkData.familyKnown).toBe(false);
    expect(unkData.familyCode).toBe(0x0100);

    // 4. Malformed --asset flag exits USAGE (1), never TX_FAILED (6)
    const badAssetCap = makeCapturedIo();
    const badAssetRes = await runRecoverCli(
      ['balances', hugeExpiryId, '--rpc', 'http://127.0.0.1:8545', '--asset', 'eip155:1/erc20:0x1111111111111111111111111111111111111111'],
      badAssetCap.io,
    );
    expect(badAssetRes.exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
  });
});
