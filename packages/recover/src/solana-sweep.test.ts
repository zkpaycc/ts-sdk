import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  address,
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  lamports,
  type Signature,
} from '@solana/kit';
import {
  CORE_TERM_TAGS,
  FAMILY_CODES,
  decodeId,
  digest,
  encodeId,
  type SolanaAccountInfo,
} from '@zkpay/core';
import { schemeConstants as evmSchemeConstants } from '@zkpay/family-evm';
import {
  BPF_LOADER_UPGRADEABLE_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  deriveSolanaAta,
  deriveSolanaDepositPda,
  encodeSolanaAssetTerm,
  formatSolanaAddress,
  parseSolanaAddress,
  schemeConstants,
} from '@zkpay/family-solana';
import { FailedTransactionMetadata, LiteSVM } from 'litesvm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readTokenAmount,
  writeAccount,
  writeClassicMint,
  writeToken2022MintWithTlv,
  writeTokenAccount,
} from '../../family-solana/test/litesvm-accounts.js';
import { RECOVER_EXIT_CODES, runRecoverCli } from './index.js';

const RPC_URL = 'http://127.0.0.1:8899';
const AMOUNT = 1_000_000n;

const GENESIS = new Uint8Array(32).fill(0x44);
const DESTINATION = new Uint8Array(32).fill(0x22);
const PROGRAM = new Uint8Array(32).fill(0x33);
const PROGRAM_DATA = new Uint8Array(32).fill(0x98);
const MINT = formatSolanaAddress(new Uint8Array(32).fill(0xaa));
const OTHER_MINT = formatSolanaAddress(new Uint8Array(32).fill(0xab));
const TOKEN_ACCOUNT = formatSolanaAddress(new Uint8Array(32).fill(0x55));
const NATIVE_ASSET = `solana:${formatSolanaAddress(GENESIS).slice(0, 32)}/slip44:501`;
const STRANGER = formatSolanaAddress(new Uint8Array(32).fill(0x56));
const DIGEST_FIELD_INDEX = 5;
const { treasury: TREASURY } = schemeConstants();

const ELF = Uint8Array.from(
  fs.readFileSync(
    path.resolve(import.meta.dirname, '../../family-solana/test/fixtures/zkpay.so'),
  ),
);

type TokenKind = 'token' | 'token-2022';
const TOKEN_PROGRAMS: Readonly<Record<TokenKind, string>> = {
  token: TOKEN_PROGRAM_ID,
  'token-2022': TOKEN_2022_PROGRAM_ID,
};

function frozenProgramAccounts(): ReadonlyMap<string, SolanaAccountInfo> {
  const program = new Uint8Array(36);
  new DataView(program.buffer).setUint32(0, 2, true);
  program.set(PROGRAM_DATA, 4);
  const programData = new Uint8Array(45 + ELF.length);
  new DataView(programData.buffer).setUint32(0, 3, true);
  programData.set(ELF, 45);
  const base = { lamports: 1_000_000n, owner: BPF_LOADER_UPGRADEABLE_ID };
  return new Map([
    [formatSolanaAddress(PROGRAM), { ...base, executable: true, data: program }],
    [formatSolanaAddress(PROGRAM_DATA), { ...base, executable: false, data: programData }],
  ]);
}

function createWallet(): { readonly address: string; readonly secret: string } {
  const jwk = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  const publicKey = Buffer.from(jwk.x ?? '', 'base64url');
  const bytes = Buffer.concat([Buffer.from(jwk.d ?? '', 'base64url'), publicKey]);
  return { address: formatSolanaAddress(publicKey), secret: JSON.stringify([...bytes]) };
}

function decodeWireTransaction(base64: string) {
  return getTransactionDecoder().decode(getBase64Encoder().encode(base64));
}

function withOtherDigest(line: string): string {
  if (!line.startsWith('Program data: ')) return line;
  const fields = line.split(' ');
  fields[DIGEST_FIELD_INDEX] = Buffer.alloc(32, 0xee).toString('base64');
  return fields.join(' ');
}

function serveRpcFrom(svm: LiteSVM) {
  const programAccounts = frozenProgramAccounts();
  const sent: string[] = [];
  const calls: { readonly method: string; readonly params: readonly unknown[] }[] = [];
  const hooks: {
    beforeSend?: () => void;
    landedLogs?: (logs: readonly string[]) => readonly string[] | null;
    failedTransactionLookups: ('not found' | 'rpc error')[];
  } = { failedTransactionLookups: [] };

  function readAccount(accountAddress: string): SolanaAccountInfo | null {
    const programAccount = programAccounts.get(accountAddress);
    if (programAccount !== undefined) return programAccount;
    const account = svm.getAccount(address(accountAddress));
    if (!account.exists) return null;
    return {
      lamports: account.lamports,
      owner: account.programAddress,
      executable: account.executable,
      data: Uint8Array.from(account.data),
    };
  }

  const methods: Record<string, (first: string) => unknown> = {
    getGenesisHash: () => formatSolanaAddress(GENESIS),
    getAccountInfo: (accountAddress) => {
      const info = readAccount(accountAddress);
      return {
        value: info && {
          lamports: Number(info.lamports),
          owner: info.owner,
          executable: info.executable,
          data: [Buffer.from(info.data).toString('base64'), 'base64'],
        },
      };
    },
    getBalance: (accountAddress) => ({
      value: Number(svm.getBalance(address(accountAddress)) ?? 0n),
    }),
    getLatestBlockhash: () => ({
      value: { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 999_999 },
    }),
    simulateTransaction: (wire) => {
      const result = svm.simulateTransaction(decodeWireTransaction(wire));
      return {
        value: {
          err: result instanceof FailedTransactionMetadata ? result.toString() : null,
          logs: result.meta().logs(),
        },
      };
    },
    sendTransaction: (wire) => {
      hooks.beforeSend?.();
      sent.push(wire);
      const result = svm.sendTransaction(decodeWireTransaction(wire));
      const meta = result instanceof FailedTransactionMetadata ? result.meta() : result;
      return getBase58Decoder().decode(meta.signature());
    },
    getSignatureStatuses: () => ({ value: [{ err: null, confirmationStatus: 'confirmed' }] }),
    getTransaction: (signature) => {
      const failure = hooks.failedTransactionLookups.shift();
      if (failure === 'not found') return null;
      if (failure === 'rpc error') return undefined;
      const result = svm.getTransaction(signature as Signature);
      if (result === null) return null;
      const meta = result instanceof FailedTransactionMetadata ? result.meta() : result;
      const logs = meta.logs();
      return { meta: { logMessages: hooks.landedLogs ? hooks.landedLogs(logs) : logs } };
    },
  };

  vi.stubGlobal('fetch', (_url: unknown, init: RequestInit) => {
    const { id, method, params } = JSON.parse(init.body as string) as {
      id: number;
      method: string;
      params: readonly unknown[];
    };
    calls.push({ method, params });
    const [first] = params;
    const key = Array.isArray(first) ? String(first[0]) : String(first);
    const result = methods[method]?.(key);
    return Promise.resolve(
      Response.json(
        result === undefined
          ? { jsonrpc: '2.0', id, error: { code: -32_603, message: `${method} failed` } }
          : { jsonrpc: '2.0', id, result },
      ),
    );
  });
  return { sent, calls, hooks };
}

function setUp(kind: TokenKind = 'token') {
  const tokenProgram = TOKEN_PROGRAMS[kind];
  const svm = new LiteSVM().withSigverify(false);
  svm.addProgram(address(formatSolanaAddress(PROGRAM)), ELF);
  if (kind === 'token') {
    writeClassicMint(svm, MINT);
  } else {
    writeToken2022MintWithTlv(svm, MINT, new Uint8Array());
  }

  const idFields = {
    family: FAMILY_CODES.solana,
    scheme: 1,
    networkRef: GENESIS,
    anchor: PROGRAM,
    destination: DESTINATION,
    nonce: new Uint8Array(16).fill(0xcd),
  };
  const assetTerm = { tag: CORE_TERM_TAGS.asset, value: encodeSolanaAssetTerm(kind, MINT) };
  const id = encodeId({ ...idFields, terms: [assetTerm] });
  const deposit = deriveSolanaDepositPda(PROGRAM, DESTINATION, digest(decodeId(id).payload));
  const ataOf = (owner: Uint8Array): string =>
    deriveSolanaAta(owner, parseSolanaAddress(tokenProgram), parseSolanaAddress(MINT)).address;

  const wallet = createWallet();
  svm.airdrop(address(wallet.address), lamports(1_000_000_000n));
  writeTokenAccount(svm, ataOf(parseSolanaAddress(TREASURY)), {
    mint: MINT,
    owner: TREASURY,
    amount: 0n,
    tokenProgram,
  });

  const { sent, calls, hooks } = serveRpcFrom(svm);
  const previews: string[] = [];

  async function sweep(...flags: readonly string[]) {
    const out: string[] = [];
    const err: string[] = [];
    const { exitCode, data } = await runRecoverCli(['sweep', id, '--rpc', RPC_URL, ...flags], {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
      env: { SOL_KEY: wallet.secret },
      confirm: (preview) => {
        previews.push(preview);
        return Promise.resolve(false);
      },
    });
    return { exitCode, data, output: out.join('\n'), error: err.join('\n') };
  }

  return {
    svm,
    sent,
    calls,
    previews,
    hooks,
    id,
    nativeId: encodeId({ ...idFields, terms: [] }),
    wallet,
    depositAddress: deposit.address,
    depositAta: ataOf(deposit.addressBytes),
    destinationAta: ataOf(DESTINATION),
    treasuryAta: ataOf(parseSolanaAddress(TREASURY)),
    fund: (accountAddress: string, overrides?: Partial<Parameters<typeof writeTokenAccount>[2]>) => {
      writeTokenAccount(svm, accountAddress, {
        mint: MINT,
        owner: deposit.address,
        amount: AMOUNT,
        tokenProgram,
        ...overrides,
      });
    },
    sweep,
    sweepAndSign: (...flags: readonly string[]) =>
      sweep('--key', 'env:SOL_KEY', '--yes', ...flags),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('zkpay-recover sweep --token-account', () => {
  describe.each(['token', 'token-2022'] as const)('%s mint', (kind) => {
    it('sweeps only that account, in its own transaction', async () => {
      const t = setUp(kind);
      t.fund(TOKEN_ACCOUNT);
      t.fund(t.depositAta);
      t.svm.airdrop(address(t.depositAddress), lamports(5_000_000n));

      const { exitCode, data } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
      expect(data).toMatchObject({
        tokenAccount: TOKEN_ACCOUNT,
        assets: [{ amount: '1000000', merchant: '995000', fee: '5000' }],
      });
      expect(t.sent).toHaveLength(1);
      expect(readTokenAmount(t.svm, TOKEN_ACCOUNT)).toBe(0n);
      expect(readTokenAmount(t.svm, t.destinationAta)).toBe(995_000n);
      expect(readTokenAmount(t.svm, t.treasuryAta)).toBe(5_000n);
      expect(readTokenAmount(t.svm, t.depositAta)).toBe(AMOUNT);
      expect(t.svm.getBalance(address(t.depositAddress))).toBe(5_000_000n);
    });

    it('sends nothing and reports a frozen account as not swept', async () => {
      const t = setUp(kind);
      t.fund(TOKEN_ACCOUNT, { frozen: true });

      const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.SIMULATION_FAILED);
      expect(error).toContain('not swept');
      expect(error).toContain('deposit-token-account-frozen');
      expect(t.sent).toEqual([]);
    });

    it('does not confirm the sweep of an account closed before the transaction lands', async () => {
      const t = setUp(kind);
      t.fund(TOKEN_ACCOUNT);
      t.hooks.beforeSend = () => {
        writeAccount(t.svm, TOKEN_ACCOUNT, SYSTEM_PROGRAM_ID, new Uint8Array());
      };

      const { exitCode, error, data } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
      expect(error).toContain('no Swept record in this transaction: check the deposit balance');
      expect(data).toMatchObject({ details: { txHash: expect.any(String) as string } });
      expect(t.sent).toHaveLength(1);
    });

    it('refuses an account whose token owner is not the deposit', async () => {
      const t = setUp(kind);
      t.fund(TOKEN_ACCOUNT, { owner: STRANGER });

      const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
      expect(error).toBe(
        `Token account ${TOKEN_ACCOUNT} is owned by ${STRANGER}, not by the deposit ${t.depositAddress}`,
      );
      expect(t.sent).toEqual([]);
    });

    it('refuses an account of another mint', async () => {
      const t = setUp(kind);
      t.fund(TOKEN_ACCOUNT, { mint: OTHER_MINT });

      const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
      expect(error).toBe(`Token account ${TOKEN_ACCOUNT} holds mint ${OTHER_MINT}, not ${MINT}`);
      expect(t.sent).toEqual([]);
    });

    it('refuses an account held by the other token program', async () => {
      const t = setUp(kind);
      const [expected, actual] =
        kind === 'token'
          ? [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]
          : [TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID];
      t.fund(TOKEN_ACCOUNT, { tokenProgram: actual });

      const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
      expect(error).toBe(
        `Account ${TOKEN_ACCOUNT} is held by program ${actual}, not by the token program ${expected}`,
      );
      expect(t.sent).toEqual([]);
    });
  });

  it('refuses an account that does not exist', async () => {
    const t = setUp();

    const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(error).toBe(`Token account ${TOKEN_ACCOUNT} does not exist`);
    expect(t.sent).toEqual([]);
  });

  it('refuses a token program account that is not a token account', async () => {
    const t = setUp();

    const { exitCode, error } = await t.sweepAndSign('--token-account', MINT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(error).toBe(`Account ${MINT} is not an initialized token account`);
    expect(t.sent).toEqual([]);
  });

  it('refuses a value that is not a Solana address', async () => {
    const t = setUp();

    const { exitCode, error } = await t.sweepAndSign('--token-account', 'not-an-address');

    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(error).toContain('Invalid --token-account');
  });

  it('has nothing to sweep when the account holds at most 1 atomic unit', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT, { amount: 1n });

    const { exitCode } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.NOTHING_TO_SWEEP);
    expect(t.sent).toEqual([]);
  });

  it('does not claim success when the RPC returns no logs', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);
    t.hooks.landedLogs = () => null;

    const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
    expect(error).toContain('returned no logs');
  });

  it('does not take a Swept record of another payment as its own', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);
    t.hooks.landedLogs = (logs) => logs.map(withOtherDigest);

    const { exitCode, error } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
    expect(error).toContain('no Swept record in this transaction: check the deposit balance');
  });

  it('asks again for the landed transaction until the RPC returns it', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);
    t.hooks.failedTransactionLookups = ['not found', 'rpc error'];

    const { exitCode, data } = await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const { txHash } = data as { txHash: string };
    const lookup = [
      txHash,
      { commitment: 'confirmed', encoding: 'base64', maxSupportedTransactionVersion: 0 },
    ];
    expect(t.calls.filter(({ method }) => method === 'getTransaction')).toEqual(
      Array.from({ length: 3 }, () => ({ method: 'getTransaction', params: lookup })),
    );
  });

  it('simulates at the commitment it read the account at', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);

    await t.sweepAndSign('--token-account', TOKEN_ACCOUNT);

    const simulation = t.calls.find(({ method }) => method === 'simulateTransaction');
    const accountRead = t.calls.find(
      ({ method, params }) => method === 'getAccountInfo' && params[0] === TOKEN_ACCOUNT,
    );
    expect(accountRead?.params[1]).toMatchObject({ commitment: 'confirmed' });
    expect(simulation?.params[1]).toMatchObject({ commitment: 'confirmed' });
  });

  it('prints an unsigned transaction for that account without sending it', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);

    const { exitCode, data } = await t.sweep(
      '--token-account',
      TOKEN_ACCOUNT,
      '--print-unsigned',
      '--sender',
      t.wallet.address,
    );

    expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    const { unsignedBase64 } = data as { unsignedBase64: string };
    const { messageBytes } = decodeWireTransaction(unsignedBase64);
    const message = getCompiledTransactionMessageDecoder().decode(messageBytes);
    expect(message.staticAccounts).toContain(TOKEN_ACCOUNT);
    expect(message.staticAccounts).not.toContain(t.depositAta);
    expect(t.sent).toEqual([]);
  });

  it('names the token account in the preview and sends nothing when it is declined', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);

    const { exitCode, data } = await t.sweep(
      '--token-account',
      TOKEN_ACCOUNT,
      '--key',
      'env:SOL_KEY',
    );

    expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    expect(data).toMatchObject({ aborted: true });
    expect(t.previews).toHaveLength(1);
    expect(t.previews[0]).toContain(`Token account: ${TOKEN_ACCOUNT}`);
    expect(t.previews[0]).toContain('total=1000000 merchant=995000 fee=5000');
    expect(t.sent).toEqual([]);
  });

  it('takes the mint from --asset when the payment ID is for the native coin', async () => {
    const t = setUp();
    const run = (...flags: readonly string[]) =>
      runRecoverCli(
        ['sweep', t.nativeId, '--rpc', RPC_URL, '--token-account', TOKEN_ACCOUNT, ...flags],
        { stdout: () => undefined, stderr: () => undefined },
      );

    expect(await run()).toMatchObject({
      exitCode: RECOVER_EXIT_CODES.USAGE,
      data: { error: '--token-account needs one token: pass --asset once with its mint' },
    });
    expect(await run('--asset', MINT)).toMatchObject({
      data: { error: `Token account ${TOKEN_ACCOUNT} does not exist` },
    });
  });

  it.each([
    ['two assets', ['--asset', MINT, '--asset', OTHER_MINT]],
    ['the native coin', ['--asset', NATIVE_ASSET]],
  ])('refuses %s', async (_name, assetFlags) => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);

    const { exitCode, error } = await t.sweepAndSign(
      '--token-account',
      TOKEN_ACCOUNT,
      ...assetFlags,
    );

    expect(exitCode).toBe(RECOVER_EXIT_CODES.USAGE);
    expect(error).toContain('--token-account needs one token');
  });

  it('is accepted only by sweep on Solana', async () => {
    const t = setUp();
    const evmId = encodeId({
      family: FAMILY_CODES.eip155,
      scheme: 1,
      networkRef: new Uint8Array([0x21, 0x05]),
      anchor: evmSchemeConstants().factoryBytes,
      destination: new Uint8Array(20).fill(0x11),
      nonce: new Uint8Array(16).fill(0xab),
      terms: [],
    });
    for (const [command, id] of [
      ['balances', t.id],
      ['sweep', evmId],
    ] as const) {
      expect(
        await runRecoverCli(
          [command, id, '--rpc', RPC_URL, `--token-account=${TOKEN_ACCOUNT}`],
          { stderr: () => undefined },
        ),
      ).toMatchObject({
        exitCode: RECOVER_EXIT_CODES.USAGE,
        data: { error: '--token-account works only with sweep on Solana' },
      });
    }
  });

  it('requires a value', async () => {
    const t = setUp();

    expect(await t.sweep('--token-account', '--yes')).toMatchObject({
      exitCode: RECOVER_EXIT_CODES.USAGE,
      error: 'Option --token-account requires an address',
    });
  });
});

describe('zkpay-recover on Solana without --token-account', () => {
  describe.each(['token', 'token-2022'] as const)('%s mint', (kind) => {
    it('sweeps the deposit ATA', async () => {
      const t = setUp(kind);
      t.fund(t.depositAta);
      t.fund(TOKEN_ACCOUNT);

      const { exitCode, data } = await t.sweepAndSign();

      expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
      expect(data).toMatchObject({
        assets: [{ amount: '1000000', merchant: '995000', fee: '5000' }],
      });
      expect(data).not.toHaveProperty('tokenAccount');
      expect(data).not.toHaveProperty('unconfirmed');
      expect(readTokenAmount(t.svm, t.depositAta)).toBe(0n);
      expect(readTokenAmount(t.svm, TOKEN_ACCOUNT)).toBe(AMOUNT);
      expect(readTokenAmount(t.svm, t.destinationAta)).toBe(995_000n);
    });

    it('sends nothing and reports a frozen ATA as not swept', async () => {
      const t = setUp(kind);
      t.fund(t.depositAta, { frozen: true });

      const { exitCode, error } = await t.sweepAndSign();

      expect(exitCode).toBe(RECOVER_EXIT_CODES.SIMULATION_FAILED);
      expect(error).toContain('not swept');
      expect(error).toContain('deposit-token-account-frozen');
      expect(t.sent).toEqual([]);
    });

    it('reports an ATA frozen before the transaction lands as not swept', async () => {
      const t = setUp(kind);
      t.fund(t.depositAta);
      t.hooks.beforeSend = () => {
        t.fund(t.depositAta, { frozen: true });
      };

      const { exitCode, error, data } = await t.sweepAndSign();

      expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
      expect(error).toContain('not swept');
      expect(error).toContain('deposit-token-account-frozen');
      expect(data).toMatchObject({ details: { txHash: expect.any(String) as string } });
      expect(readTokenAmount(t.svm, t.depositAta)).toBe(AMOUNT);
    });
  });

  describe('native SOL', () => {
    it('reports the amounts in the Swept record', async () => {
      const t = setUp();
      t.svm.airdrop(address(t.depositAddress), lamports(5_000_000n));

      const { exitCode, data } = await t.sweepAndSign('--asset', NATIVE_ASSET);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
      // The unfunded treasury cannot hold a fee this small, so the program waives it.
      expect(data).toMatchObject({
        assets: [{ asset: NATIVE_ASSET, amount: '5000000', merchant: '5000000', fee: '0' }],
      });
      expect(t.svm.getBalance(address(formatSolanaAddress(DESTINATION)))).toBe(5_000_000n);
    });

    it('sends nothing when the payout would leave the destination below rent', async () => {
      const t = setUp();
      t.svm.setAccount({
        address: address(t.depositAddress),
        data: new Uint8Array(),
        executable: false,
        lamports: lamports(t.svm.minimumBalanceForRentExemption(0n) / 2n),
        programAddress: address(SYSTEM_PROGRAM_ID),
        space: 0n,
      });

      const { exitCode, error } = await t.sweepAndSign('--asset', NATIVE_ASSET);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.SIMULATION_FAILED);
      expect(error).toContain('not swept');
      expect(error).toContain('destination-below-rent');
      expect(t.sent).toEqual([]);
    });
  });

  describe('native SOL and a token together', () => {
    function setUpBoth(ata?: { readonly frozen: boolean }) {
      const t = setUp();
      t.svm.airdrop(address(t.depositAddress), lamports(5_000_000n));
      t.fund(t.depositAta, ata);
      return t;
    }

    it('reports each asset from its own record', async () => {
      const t = setUpBoth();

      const { exitCode, data } = await t.sweepAndSign('--asset', MINT, '--asset', NATIVE_ASSET);

      expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
      expect(data).toMatchObject({
        assets: [
          { amount: '1000000', merchant: '995000', fee: '5000' },
          { asset: NATIVE_ASSET, amount: '5000000', merchant: '5000000', fee: '0' },
        ],
      });
      expect(t.sent).toHaveLength(1);
    });

    it('sweeps the SOL and reports the frozen token as not swept', async () => {
      const t = setUpBoth({ frozen: true });

      const { exitCode, data, output } = await t.sweepAndSign();

      expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
      expect(data).toMatchObject({
        txHash: expect.any(String) as string,
        assets: [{ asset: NATIVE_ASSET, amount: '5000000' }],
        unconfirmed: [
          {
            asset: expect.stringContaining(MINT) as string,
            status: 'not swept, payout deferred: deposit-token-account-frozen',
          },
        ],
      });
      expect((data as { assets: unknown[] }).assets).toHaveLength(1);
      expect(output).toContain('not swept, payout deferred: deposit-token-account-frozen');
      expect(t.svm.getBalance(address(formatSolanaAddress(DESTINATION)))).toBe(5_000_000n);
      expect(readTokenAmount(t.svm, t.depositAta)).toBe(AMOUNT);
    });

    it('reports an asset whose record was cut from the logs as unknown', async () => {
      const t = setUpBoth();
      t.hooks.landedLogs = (logs) => [
        ...logs.slice(0, logs.findLastIndex((line) => line.startsWith('Program data: '))),
        'Log truncated',
      ];

      const { exitCode, data } = await t.sweepAndSign();

      expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
      expect(data).toMatchObject({
        assets: [{ asset: NATIVE_ASSET, amount: '5000000' }],
        unconfirmed: [{ status: 'unknown, logs truncated: check the deposit balance' }],
      });
    });

    it('names the frozen token as not swept in the preview', async () => {
      const t = setUpBoth({ frozen: true });

      const { exitCode } = await t.sweep('--key', 'env:SOL_KEY');

      expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
      expect(t.previews[0]).toContain(`${NATIVE_ASSET}: total=5000000`);
      expect(t.previews[0]).toContain(
        `${MINT}: not swept, payout deferred: deposit-token-account-frozen`,
      );
      expect(t.sent).toEqual([]);
    });
  });

  it('sweeps and reports an asset once when --asset names it twice', async () => {
    const t = setUp();
    t.fund(t.depositAta);

    const { exitCode, data } = await t.sweepAndSign('--asset', MINT, '--asset', MINT);

    expect(exitCode).toBe(RECOVER_EXIT_CODES.DONE);
    expect((data as { assets: unknown[] }).assets).toHaveLength(1);
  });

  it('does not claim success when the RPC returns no logs', async () => {
    const t = setUp();
    t.fund(t.depositAta);
    t.hooks.landedLogs = () => null;

    const { exitCode, error } = await t.sweepAndSign();

    expect(exitCode).toBe(RECOVER_EXIT_CODES.TX_FAILED);
    expect(error).toContain('returned no logs');
  });

  it('reads a zero balance when tokens sit only in another account of the deposit', async () => {
    const t = setUp();
    t.fund(TOKEN_ACCOUNT);

    const { data } = await runRecoverCli(['balances', t.id, '--rpc', RPC_URL, '--asset', MINT], {
      stdout: () => undefined,
    });

    expect(data).toMatchObject({ balances: [{ amount: '0', account: t.depositAta }] });
    expect((await t.sweepAndSign()).exitCode).toBe(RECOVER_EXIT_CODES.NOTHING_TO_SWEEP);
  });
});
