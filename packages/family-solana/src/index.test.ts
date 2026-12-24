import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AccountRole,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  isOffCurveAddress,
  type Blockhash,
} from '@solana/kit';
import {
  AddressError,
  CORE_TERM_TAGS,
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  createAdapterSet,
  decodeId,
  encodeId,
  type AssetRef,
  type DecodedId,
  type SolanaAccountInfo,
  type SolanaReader,
  type Term,
} from '@zkpay/core';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  BPF_LOADER_UPGRADEABLE_ID,
  DEPOSIT_SEED_PREFIX,
  FAMILY_SOLANA_CODE,
  FAMILY_SOLANA_FAMILY,
  FAMILY_SOLANA_PACKAGE_NAME,
  FAMILY_SOLANA_SCHEMES,
  MAX_HOOK_EXTRAS,
  SYSTEM_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  buildSolanaPaymentRequest,
  bytesToHex,
  computeFreshDestinationMinimum,
  computeSolanaFee,
  computeSolanaProgramHash,
  createSolanaRpcReader,
  decodeSolanaAssetTerm,
  decodeSolanaPubkeyRaw,
  decodeSolanaTokenAccount,
  deriveSolanaAta,
  deriveSolanaDepositPda,
  encodeSolanaAssetTerm,
  formatSolanaAddress,
  isOnEd25519Curve,
  listDepositSignatures,
  parseSolanaAddress,
  parseSolanaLogLine,
  parseSolanaLogLines,
  schemeConstants,
  solanaAdapter,
  verifyUpgradeableProgramAccounts,
} from './index.js';
import { SOLANA_1_SCHEME } from './schemes/solana-1.gen.js';
import {
  buildHookExtrasUnion,
  buildSweep,
  simulateSweep,
  type SolanaSimulationRpc,
  type SolanaUnsignedSweepPayload,
} from './sweep.js';
import { encodeTokenAccount } from '../test/litesvm-accounts.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = path.resolve(THIS_DIR, '..');
const FIXTURES_DIR = path.join(PACKAGE_DIR, 'test', 'fixtures');

const SOLANA_MAINNET_GENESIS = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const SOLANA_DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAINNET_REF = decodeSolanaPubkeyRaw(SOLANA_MAINNET_GENESIS);
const DEVNET_REF = decodeSolanaPubkeyRaw(SOLANA_DEVNET_GENESIS);

const SAMPLE_PROGRAM_ID = '7zkPay11111111111111111111111111111111111111';
const OTHER_PROGRAM_ID = '9zkPay22222222222222222222222222222222222222';
const SAMPLE_PROGRAM_DATA_ID = 'BPFLoaderUpgradeab1e11111111111111111111112';
const SAMPLE_DEST = 'GthHv5Dkk15SvJVU1uPhChJDwSEQKpqkqzkgNouJQC2m';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const PYUSD_MINT = '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo';

const COMMITTED_ELF = Uint8Array.from(fs.readFileSync(path.join(FIXTURES_DIR, 'zkpay.so')));

interface DraftVectorCase {
  readonly name: string;
  readonly kind: 'native' | 'token' | 'token-2022';
  readonly programId: string;
  readonly destination: string;
  readonly destinationHex: string;
  readonly digestHex: string;
  readonly deposit: string;
  readonly depositBump: number;
  readonly tokenProgram: string | null;
  readonly mint: string | null;
  readonly depositAta: string | null;
  readonly depositAtaBump: number | null;
}

interface DraftVectorFile {
  readonly cases: readonly DraftVectorCase[];
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function encodeMinimalUint(value: bigint): Uint8Array {
  if (value === 0n) return new Uint8Array([0]);
  const bytes: number[] = [];
  let v = value;
  while (v > 0n) {
    bytes.push(Number(v & 0xffn));
    v >>= 8n;
  }
  bytes.reverse();
  return new Uint8Array(bytes);
}

function makeSeededBytes(seed: number, len: number): Uint8Array {
  let state = seed >>> 0;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    out[i] = (state >>> 24) & 0xff;
  }
  return out;
}

function makeProgramAccountData(programDataAddr: string): Uint8Array {
  const out = new Uint8Array(36);
  new DataView(out.buffer).setUint32(0, 2, true);
  out.set(parseSolanaAddress(programDataAddr), 4);
  return out;
}

function makeProgramDataAccountData(
  elfBytes: Uint8Array,
  opts?: { readonly upgradeAuthority?: Uint8Array | null; readonly slot?: bigint; readonly trailingZeros?: number },
): Uint8Array {
  const trailing = opts?.trailingZeros ?? 0;
  const out = new Uint8Array(45 + elfBytes.length + trailing);
  const view = new DataView(out.buffer);
  view.setUint32(0, 3, true);
  view.setBigUint64(4, opts?.slot ?? 123_456_789n, true);
  if (opts?.upgradeAuthority !== undefined && opts.upgradeAuthority !== null) {
    out[12] = 1;
    out.set(opts.upgradeAuthority.subarray(0, 32), 13);
  } else {
    out[12] = 0;
  }
  out.set(elfBytes, 45);
  return out;
}

function makeSolanaId(opts?: {
  readonly networkRef?: Uint8Array;
  readonly scheme?: number;
  readonly anchor?: Uint8Array;
  readonly destination?: Uint8Array;
  readonly nonce?: Uint8Array;
  readonly assetTerm?: Uint8Array;
  readonly amount?: bigint;
}): DecodedId {
  const terms: Term[] = [];
  if (opts?.assetTerm !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.asset, value: opts.assetTerm });
  }
  if (opts?.amount !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(opts.amount) });
  }
  const text = encodeId({
    family: FAMILY_CODES.solana,
    scheme: opts?.scheme ?? 1,
    networkRef: opts?.networkRef ?? MAINNET_REF,
    anchor: opts?.anchor ?? parseSolanaAddress(SAMPLE_PROGRAM_ID),
    destination: opts?.destination ?? parseSolanaAddress(SAMPLE_DEST),
    nonce: opts?.nonce ?? new Uint8Array(16).fill(0x55),
    terms,
  });
  return decodeId(text);
}

function makeFixtureReader(overrides?: {
  readonly genesisHash?: string;
  readonly accounts?: Readonly<Record<string, SolanaAccountInfo | null>>;
  readonly balances?: Readonly<Record<string, bigint>>;
  readonly tokenBalances?: Readonly<Record<string, bigint | null>>;
  readonly signatures?: readonly string[];
  readonly throwOnRead?: boolean;
}): SolanaReader {
  const defaultAccounts: Record<string, SolanaAccountInfo | null> = {
    [SAMPLE_PROGRAM_ID]: {
      lamports: 1_141_440n,
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: true,
      data: makeProgramAccountData(SAMPLE_PROGRAM_DATA_ID),
    },
    [SAMPLE_PROGRAM_DATA_ID]: {
      lamports: 100_000_000n,
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: false,
      data: makeProgramDataAccountData(COMMITTED_ELF, { trailingZeros: 64 }),
    },
    ...overrides?.accounts,
  };

  return {
    getGenesisHash() {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      return Promise.resolve(overrides?.genesisHash ?? SOLANA_MAINNET_GENESIS);
    },
    getAccountInfo(addr: string) {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      return Promise.resolve(defaultAccounts[addr] ?? null);
    },
    getBalance(addr: string) {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      return Promise.resolve(overrides?.balances?.[addr] ?? 0n);
    },
    getTokenAccountBalance(ata: string) {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      return Promise.resolve(overrides?.tokenBalances?.[ata] ?? null);
    },
    getSignaturesForAddress() {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      return Promise.resolve(overrides?.signatures ?? []);
    },
  };
}

describe('@zkpay/family-solana core conformance', () => {
  const otherProgram = parseSolanaAddress(OTHER_PROGRAM_ID);

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: solanaAdapter,
      validId: makeSolanaId({ networkRef: MAINNET_REF }),
      otherId: makeSolanaId({ networkRef: DEVNET_REF }),
      invalidAnchorId: makeSolanaId({ anchor: otherProgram }),
      reader: makeFixtureReader(),
      validAddresses: [
        { text: SAMPLE_DEST, network: MAINNET_REF, canonicalText: SAMPLE_DEST },
        { text: USDC_MINT, network: MAINNET_REF, canonicalText: USDC_MINT },
        { text: PYUSD_MINT, network: DEVNET_REF, canonicalText: PYUSD_MINT },
      ],
      invalidAddresses: [
        { text: '', expectedCode: 'ADDRESS_SHAPE' },
        { text: 'not-valid-base58-0OIl', expectedCode: 'ADDRESS_SHAPE' },
        { text: '1111111111111111111111111111111', expectedCode: 'ADDRESS_SHAPE' },
        { text: SYSTEM_PROGRAM_ID, expectedCode: 'ADDRESS_ZERO' },
      ],
    },
  );

  it('registers cleanly in createAdapterSet and exports package constants', () => {
    expect(FAMILY_SOLANA_PACKAGE_NAME).toBe('@zkpay/family-solana');
    expect(FAMILY_SOLANA_FAMILY).toBe('solana');
    expect(FAMILY_SOLANA_CODE).toBe(FAMILY_CODES.solana);
    expect(FAMILY_SOLANA_SCHEMES).toEqual([1]);

    const set = createAdapterSet([solanaAdapter]);
    expect(set.forId(makeSolanaId())).toBe(solanaAdapter);

    const constants = schemeConstants();
    expect(constants.scheme).toBe(1);
    expect(constants.sbpfVersion).toBe('v3');
    expect(constants.elfLength).toBe(COMMITTED_ELF.length);
    expect(constants.programHash).toBe(computeSolanaProgramHash(COMMITTED_ELF).programHash);
  });
});

describe('@zkpay/family-solana pure-JS Ed25519 PDA & ATA derivation', () => {
  it('matches all 20 draft-deposit-cases.json vectors exactly', () => {
    const vectors = JSON.parse(
      fs.readFileSync(path.join(FIXTURES_DIR, 'draft-deposit-cases.json'), 'utf8'),
    ) as DraftVectorFile;
    expect(vectors.cases.length).toBe(20);

    for (const c of vectors.cases) {
      const programBytes = parseSolanaAddress(c.programId);
      const destBytes = hexToBytes(c.destinationHex);
      const digestBytes = hexToBytes(c.digestHex);
      expect(formatSolanaAddress(destBytes)).toBe(c.destination);

      const pda = deriveSolanaDepositPda(programBytes, destBytes, digestBytes);
      expect(pda.address, c.name).toBe(c.deposit);
      expect(pda.bump, c.name).toBe(c.depositBump);

      if (c.tokenProgram !== null && c.mint !== null) {
        const ata = deriveSolanaAta(
          pda.addressBytes,
          parseSolanaAddress(c.tokenProgram),
          parseSolanaAddress(c.mint),
        );
        expect(ata.address, `${c.name} ATA`).toBe(c.depositAta);
        expect(ata.bump, `${c.name} ATA bump`).toBe(c.depositAtaBump);
      }
    }
  });

  it('matches @solana/kit getProgramDerivedAddress across 500 pseudorandom deposit & ATA tuples', async () => {
    const addrEncoder = getAddressEncoder();
    const tokenProgBytes = parseSolanaAddress(TOKEN_PROGRAM_ID);
    const token22ProgBytes = parseSolanaAddress(TOKEN_2022_PROGRAM_ID);

    for (let i = 0; i < 500; i += 1) {
      const progBytes = makeSeededBytes(i * 4 + 1, 32);
      progBytes[31] = (progBytes[31] ?? 0) | 1;
      const destBytes = makeSeededBytes(i * 4 + 2, 32);
      destBytes[31] = (destBytes[31] ?? 0) | 1;
      const digBytes = makeSeededBytes(i * 4 + 3, 32);
      const mintBytes = makeSeededBytes(i * 4 + 4, 32);
      mintBytes[31] = (mintBytes[31] ?? 0) | 1;

      const pureDeposit = deriveSolanaDepositPda(progBytes, destBytes, digBytes);
      const [kitDepositAddr, kitDepositBump] = await getProgramDerivedAddress({
        programAddress: address(formatSolanaAddress(progBytes)),
        seeds: [DEPOSIT_SEED_PREFIX, destBytes, digBytes],
      });
      expect(pureDeposit.address).toBe(kitDepositAddr);
      expect(pureDeposit.bump).toBe(kitDepositBump);
      expect(isOnEd25519Curve(pureDeposit.addressBytes)).toBe(false);
      expect(isOffCurveAddress(address(pureDeposit.address))).toBe(true);

      const tokProg = i % 2 === 0 ? tokenProgBytes : token22ProgBytes;
      const pureAta = deriveSolanaAta(pureDeposit.addressBytes, tokProg, mintBytes);
      const [kitAtaAddr, kitAtaBump] = await getProgramDerivedAddress({
        programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
        seeds: [addrEncoder.encode(kitDepositAddr), tokProg, mintBytes],
      });
      expect(pureAta.address).toBe(kitAtaAddr);
      expect(pureAta.bump).toBe(kitAtaBump);
    }
  });

  it('matches @solana/kit isOffCurveAddress on Ed25519 boundary points (zero, sign bit, y >= p)', () => {
    const edgeCases: Uint8Array[] = [
      new Uint8Array(32), // y = 0, sign = 0 -> on curve (identity-adjacent / order-4)
      (() => {
        const b = new Uint8Array(32);
        b[0] = 1; // identity point (0, 1), sign = 0 -> on curve
        return b;
      })(),
      (() => {
        const b = new Uint8Array(32);
        b[0] = 1;
        b[31] = 0x80; // (0, 1) with sign = 1 -> invalid negative zero -> off curve
        return b;
      })(),
      (() => {
        const b = new Uint8Array(32).fill(0xff);
        b[31] = 0x7f; // 2^255 - 1 (> p)
        return b;
      })(),
      (() => {
        const b = new Uint8Array(32).fill(0xff); // 2^255 - 1 with sign = 1
        return b;
      })(),
      (() => {
        // y = p - 1 = 2^255 - 20 (x = 0, sign = 0 -> on curve)
        const b = new Uint8Array(32).fill(0xff);
        b[0] = 0xec;
        b[31] = 0x7f;
        return b;
      })(),
      (() => {
        // y = p - 1 with sign = 1 (x = 0, negative zero -> off curve)
        const b = new Uint8Array(32).fill(0xff);
        b[0] = 0xec;
        b[31] = 0xff;
        return b;
      })(),
    ];

    for (const candidate of edgeCases) {
      const kitOffCurve = isOffCurveAddress(address(formatSolanaAddress(candidate)));
      expect(isOnEd25519Curve(candidate), bytesToHex(candidate)).toBe(!kitOffCurve);
    }
  });

  it('round-trips 33-byte Solana asset terms for Token and Token-2022', () => {
    const usdcTerm = encodeSolanaAssetTerm('token', USDC_MINT);
    expect(usdcTerm.length).toBe(33);
    expect(usdcTerm[0]).toBe(0);
    const decodedUsdc = decodeSolanaAssetTerm(usdcTerm);
    expect(decodedUsdc.tokenProgramKind).toBe('token');
    expect(decodedUsdc.tokenProgramId).toBe(TOKEN_PROGRAM_ID);
    expect(decodedUsdc.mint).toBe(USDC_MINT);

    const pyusdTerm = encodeSolanaAssetTerm('token-2022', PYUSD_MINT);
    expect(pyusdTerm[0]).toBe(1);
    const decodedPyusd = decodeSolanaAssetTerm(pyusdTerm);
    expect(decodedPyusd.tokenProgramKind).toBe('token-2022');
    expect(decodedPyusd.tokenProgramId).toBe(TOKEN_2022_PROGRAM_ID);
    expect(decodedPyusd.mint).toBe(PYUSD_MINT);

    const badSelector = new Uint8Array(33);
    badSelector[0] = 2;
    expect(() => decodeSolanaAssetTerm(badSelector)).toThrow(RangeError);
    expect(() => decodeSolanaAssetTerm(new Uint8Array(32))).toThrow(RangeError);
    expect(() => parseSolanaAddress(SYSTEM_PROGRAM_ID)).toThrow(AddressError);
  });
});

describe('@zkpay/family-solana createReader URLs', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports the HTTP status of an RPC URL that is relative to the page', async () => {
    vi.stubGlobal('location', { href: 'https://shop.example/checkout' });
    const reader = createSolanaRpcReader('/rpc', {
      fetch: () => Promise.resolve(new Response(null, { status: 401 })),
    });
    await expect(reader.getGenesisHash()).rejects.toThrow(
      new Error('Solana RPC HTTP 401 from https://shop.example'),
    );
  });

  it('refuses an RPC URL that fetch cannot request, without repeating it', () => {
    expect(() => createSolanaRpcReader(['https://rpc.example', 'rpc.example/api-key'])).toThrow(
      new RangeError('RPC URL must be an http:// or https:// URL without a username or password'),
    );
  });
});

describe('@zkpay/family-solana checkAnchor, checkDestination, paymentRequest, readBalances', () => {
  it('classifies every checkAnchor failure mode cleanly', async () => {
    const id = makeSolanaId();

    expect(await solanaAdapter.checkAnchor(id)).toEqual({ status: 'unchecked', reason: 'no-reader' });

    const verified = await solanaAdapter.checkAnchor(id, { reader: makeFixtureReader() });
    expect(verified.status).toBe('verified');
    if (verified.status === 'verified') {
      expect(verified.anchor.constants['programHash']).toBe(SOLANA_1_SCHEME.programHash);
      expect(verified.anchor.constants['programData']).toBe(SAMPLE_PROGRAM_DATA_ID);
      expect(verified.anchor.constants['deploySlot']).toBe('123456789');
    }

    // Wrong cluster genesis hash
    expect(
      await solanaAdapter.checkAnchor(id, {
        reader: makeFixtureReader({ genesisHash: SOLANA_DEVNET_GENESIS }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'network-mismatch' });

    // Program not deployed
    expect(
      await solanaAdapter.checkAnchor(id, {
        reader: makeFixtureReader({ accounts: { [SAMPLE_PROGRAM_ID]: null } }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'not-deployed' });

    // Non-null upgrade authority -> upgradeable
    expect(
      await solanaAdapter.checkAnchor(id, {
        reader: makeFixtureReader({
          accounts: {
            [SAMPLE_PROGRAM_DATA_ID]: {
              lamports: 100_000_000n,
              owner: BPF_LOADER_UPGRADEABLE_ID,
              executable: false,
              data: makeProgramDataAccountData(COMMITTED_ELF, {
                upgradeAuthority: parseSolanaAddress(SAMPLE_DEST),
              }),
            },
          },
        }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'upgradeable' });

    // Flipped byte in ELF -> code-mismatch
    const mutatedElf = COMMITTED_ELF.slice();
    mutatedElf[100] = (mutatedElf[100] ?? 0) ^ 0xff;
    expect(
      await solanaAdapter.checkAnchor(id, {
        reader: makeFixtureReader({
          accounts: {
            [SAMPLE_PROGRAM_DATA_ID]: {
              lamports: 100_000_000n,
              owner: BPF_LOADER_UPGRADEABLE_ID,
              executable: false,
              data: makeProgramDataAccountData(mutatedElf),
            },
          },
        }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'code-mismatch' });

    // Program account owned by System Program -> anchor-mismatch
    expect(
      await solanaAdapter.checkAnchor(id, {
        reader: makeFixtureReader({
          accounts: {
            [SAMPLE_PROGRAM_ID]: {
              lamports: 1_000_000n,
              owner: SYSTEM_PROGRAM_ID,
              executable: false,
              data: new Uint8Array(0),
            },
          },
        }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });

    // Reader throws -> reader-failed
    expect(
      await solanaAdapter.checkAnchor(id, { reader: makeFixtureReader({ throwOnRead: true }) }),
    ).toEqual({ status: 'unchecked', reason: 'reader-failed' });

    // Pure verifyUpgradeableProgramAccounts short-ELF check
    const shortData: SolanaAccountInfo = {
      lamports: 1n,
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: false,
      data: makeProgramDataAccountData(new Uint8Array(64)),
    };
    const progAcct: SolanaAccountInfo = {
      lamports: 1n,
      owner: BPF_LOADER_UPGRADEABLE_ID,
      executable: true,
      data: makeProgramAccountData(SAMPLE_PROGRAM_DATA_ID),
    };
    expect(verifyUpgradeableProgramAccounts(progAcct, shortData)).toEqual({
      ok: false,
      reason: 'code-mismatch',
    });
  });

  it('validates destinations accurately (unfunded, system-owned, executable, token, program-owned)', async () => {
    const destBytes = parseSolanaAddress(SAMPLE_DEST);

    expect(
      await solanaAdapter.checkDestination(
        destBytes,
        MAINNET_REF,
        makeFixtureReader({ throwOnRead: true }),
      ),
    ).toEqual({
      status: 'unchecked',
      reason: 'reader-failed',
    });

    // Unfunded keypair (null) -> accepted
    expect(
      await solanaAdapter.checkDestination(destBytes, MAINNET_REF, makeFixtureReader()),
    ).toEqual({ status: 'accepted' });

    // Funded System Program account -> accepted
    expect(
      await solanaAdapter.checkDestination(
        destBytes,
        MAINNET_REF,
        makeFixtureReader({
          accounts: {
            [SAMPLE_DEST]: {
              lamports: 500_000n,
              owner: SYSTEM_PROGRAM_ID,
              executable: false,
              data: new Uint8Array(0),
            },
          },
        }),
      ),
    ).toEqual({ status: 'accepted' });

    // Executable program -> refused
    expect(
      await solanaAdapter.checkDestination(
        destBytes,
        MAINNET_REF,
        makeFixtureReader({
          accounts: {
            [SAMPLE_DEST]: {
              lamports: 1_141_440n,
              owner: BPF_LOADER_UPGRADEABLE_ID,
              executable: true,
              data: new Uint8Array(36),
            },
          },
        }),
      ),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.executable });

    // Classic SPL Token account -> refused
    expect(
      await solanaAdapter.checkDestination(
        destBytes,
        MAINNET_REF,
        makeFixtureReader({
          accounts: {
            [SAMPLE_DEST]: {
              lamports: 2_039_280n,
              owner: TOKEN_PROGRAM_ID,
              executable: false,
              data: new Uint8Array(165),
            },
          },
        }),
      ),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.tokenAccount });

    // Token-2022 account -> refused
    expect(
      await solanaAdapter.checkDestination(
        destBytes,
        MAINNET_REF,
        makeFixtureReader({
          accounts: {
            [SAMPLE_DEST]: {
              lamports: 2_039_280n,
              owner: TOKEN_2022_PROGRAM_ID,
              executable: false,
              data: new Uint8Array(170),
            },
          },
        }),
      ),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.tokenAccount });

    // Arbitrary program-owned PDA -> refused
    expect(
      await solanaAdapter.checkDestination(
        destBytes,
        MAINNET_REF,
        makeFixtureReader({
          accounts: {
            [SAMPLE_DEST]: {
              lamports: 1_000_000n,
              owner: OTHER_PROGRAM_ID,
              executable: false,
              data: new Uint8Array(64),
            },
          },
        }),
      ),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.solana.programOwned });
  });

  it('builds server default, address fallback (with native rent note), and gated uri payment requests', async () => {
    const reader = makeFixtureReader();
    const nativeId = makeSolanaId({ amount: 1_000_000n });
    const check = await solanaAdapter.checkAnchor(nativeId, { reader });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const deposit = await solanaAdapter.deriveDeposit(nativeId, check.anchor);
    const idText = encodeId(nativeId.payload);

    expect(solanaAdapter.paymentRequest(nativeId, deposit)).toEqual({
      kind: 'server',
      endpointPath: `/api/solana/tx/${idText}`,
      address: deposit.address,
    });

    // Address fallback for native SOL carries the 0-byte rent note
    const nativeAddrReq = buildSolanaPaymentRequest(nativeId, deposit, { mode: 'address' });
    expect(nativeAddrReq.kind).toBe('address');
    if (nativeAddrReq.kind === 'address') {
      expect(nativeAddrReq.address).toBe(deposit.address);
      expect(nativeAddrReq.note).toContain('rent minimum');
    }

    // Token payment request in uri mode stays server unless BOTH WAL-05 flags are true
    const tokenId = makeSolanaId({ assetTerm: encodeSolanaAssetTerm('token', USDC_MINT) });
    const tokCheck = await solanaAdapter.checkAnchor(tokenId, { reader });
    expect(tokCheck.status).toBe('verified');
    if (tokCheck.status !== 'verified') return;
    const tokDeposit = await solanaAdapter.deriveDeposit(tokenId, tokCheck.anchor);
    expect(tokDeposit.extras['mint']).toBe(USDC_MINT);

    expect(
      buildSolanaPaymentRequest(tokenId, tokDeposit, { mode: 'uri', ataExists: true }).kind,
    ).toBe('server');

    const uriReq = buildSolanaPaymentRequest(tokenId, tokDeposit, {
      mode: 'uri',
      ataExists: true,
      walletSupportsOffCurveTransferRequest: true,
      displayAmount: '12.5',
    });
    expect(uriReq.kind).toBe('uri');
    if (uriReq.kind === 'uri') {
      expect(uriReq.uri).toContain(`solana:${tokDeposit.address}?`);
      expect(uriReq.uri).toContain(`spl-token=${USDC_MINT}`);
      expect(uriReq.uri).toContain('amount=12.5');
    }
  });

  it('reads native, 33-byte asset term, and 32-byte mint balances cleanly via ATA derivation', async () => {
    const id = makeSolanaId();
    const check = await solanaAdapter.checkAnchor(id, { reader: makeFixtureReader() });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;
    const deposit = await solanaAdapter.deriveDeposit(id, check.anchor);

    const usdcTerm = encodeSolanaAssetTerm('token', USDC_MINT);
    const usdcAta = deriveSolanaAta(
      deposit.raw,
      parseSolanaAddress(TOKEN_PROGRAM_ID),
      parseSolanaAddress(USDC_MINT),
    );
    const pyusdAta = deriveSolanaAta(
      deposit.raw,
      parseSolanaAddress(TOKEN_2022_PROGRAM_ID),
      parseSolanaAddress(PYUSD_MINT),
    );

    const reader = makeFixtureReader({
      balances: { [deposit.address]: 5_000_000n },
      tokenBalances: {
        [usdcAta.address]: 25_000_000n,
        [pyusdAta.address]: 9_500_000n,
      },
      signatures: ['sig1', 'sig2'],
    });

    const assets: readonly AssetRef[] = [
      { caip19: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501', raw: null, decimals: 9 },
      {
        caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${USDC_MINT}`,
        raw: usdcTerm,
        decimals: 6,
      },
      {
        caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${PYUSD_MINT}`,
        raw: parseSolanaAddress(PYUSD_MINT),
        decimals: 6,
      },
    ];

    const balances = await solanaAdapter.readBalances(deposit, assets, reader);
    expect(balances).toEqual([
      { asset: assets[0], amount: 5_000_000n, account: deposit.address },
      { asset: assets[1], amount: 25_000_000n, account: usdcAta.address },
      { asset: assets[2], amount: 9_500_000n, account: pyusdAta.address },
    ]);
    expect(await listDepositSignatures(deposit.address, reader, 10)).toEqual(['sig1', 'sig2']);
  });

  it('handles JSON-RPC failover and SPL token account state bounds in createSolanaRpcReader', async () => {
    const tokenData = new Uint8Array(165);
    new DataView(tokenData.buffer).setBigUint64(64, 42_000_000n, true);
    tokenData[108] = 1; // Initialized

    const uninitData = new Uint8Array(165);
    new DataView(uninitData.buffer).setBigUint64(64, 99_000_000n, true);
    uninitData[108] = 0; // Uninitialized -> must return null

    let calls = 0;
    const mockFetch: typeof globalThis.fetch = (input, init) => {
      calls += 1;
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://rpc-down.invalid') {
        return Promise.reject(new Error('network error'));
      }
      const rawBody = typeof init?.body === 'string' ? init.body : '';
      const body = JSON.parse(rawBody) as { method: string; params: unknown[] };
      if (body.method === 'getGenesisHash') {
        return Promise.resolve(
          new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: SOLANA_MAINNET_GENESIS })),
        );
      }
      if (body.method === 'getAccountInfo') {
        const addr = String(body.params[0]);
        const b64 = Buffer.from(addr === 'ata-ok' ? tokenData : uninitData).toString('base64');
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              result: {
                value: {
                  lamports: 2_039_280,
                  owner: TOKEN_PROGRAM_ID,
                  executable: false,
                  data: [b64, 'base64'],
                },
              },
            }),
          ),
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 3, result: { value: 12345 } })),
      );
    };

    const reader = createSolanaRpcReader(
      ['https://rpc-down.invalid', 'https://rpc-ok.invalid'],
      { fetch: mockFetch },
    );
    expect(await reader.getGenesisHash()).toBe(SOLANA_MAINNET_GENESIS);
    expect(await reader.getTokenAccountBalance('ata-ok')).toBe(42_000_000n);
    expect(await reader.getTokenAccountBalance('ata-uninit')).toBeNull();
    expect(await reader.getBalance(SAMPLE_DEST)).toBe(12_345n);
    expect(calls).toBeGreaterThanOrEqual(4);
  });

  it.each([
    ['an HTTP error', new Response(null, { status: 401 }), 'Solana RPC HTTP 401 from https://rpc.example'],
    [
      'a missing result',
      Response.json({ jsonrpc: '2.0', id: 1 }),
      'Solana RPC response missing result from https://rpc.example',
    ],
  ])('names only the origin of the RPC URL on %s', async (_case, response, message) => {
    const reader = createSolanaRpcReader('https://rpc.example/v2/api-key?token=secret', {
      fetch: () => Promise.resolve(response),
    });
    await expect(reader.getGenesisHash()).rejects.toThrow(new Error(message));
  });

  it('computes fee math, fresh destination minimum, hook extras union, and log parsing cleanly', () => {
    expect(computeSolanaFee(0n)).toEqual({ fee: 0n, merchant: 0n });
    expect(computeSolanaFee(1n)).toEqual({ fee: 0n, merchant: 0n });
    expect(computeSolanaFee(2n)).toEqual({ fee: 1n, merchant: 1n });
    expect(computeSolanaFee(1_000_000n)).toEqual({ fee: 5_000n, merchant: 995_000n });
    expect(computeFreshDestinationMinimum(329_600n)).toBe(331_257n);

    // buildHookExtrasUnion deduplication, writable escalation, strictly non-signer, and 20-cap
    const union = buildHookExtrasUnion(
      [
        { address: USDC_MINT, isWritable: false },
        { address: PYUSD_MINT, isWritable: false },
      ],
      [{ address: USDC_MINT, isWritable: true }],
    );
    expect(union).toEqual([
      { address: address(USDC_MINT), role: AccountRole.WRITABLE },
      { address: address(PYUSD_MINT), role: AccountRole.READONLY },
    ]);

    const tooMany = Array.from({ length: MAX_HOOK_EXTRAS + 1 }, (_, idx) => {
      const b = makeSeededBytes(idx + 100, 32);
      b[31] = (b[31] ?? 0) | 1;
      return { address: formatSolanaAddress(b), isWritable: false };
    });
    expect(() => buildHookExtrasUnion(tooMany)).toThrow(RangeError);

    // Non-matching log lines are ignored cleanly
    expect(parseSolanaLogLine('Program log: hello')).toBeNull();
    expect(parseSolanaLogLine('Program data: not-base64!!!')).toBeNull();
    expect(parseSolanaLogLines(['Program invoke [1]', 'Program success'])).toEqual([]);
  });

  it('builds unsigned sweep instructions and supports simulateSweep', async () => {
    const id = makeSolanaId();
    const check = await solanaAdapter.checkAnchor(id, { reader: makeFixtureReader() });
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const nativeAsset: AssetRef = {
      caip19: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      raw: null,
      decimals: 9,
    };
    const tokenAsset: AssetRef = {
      caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${PYUSD_MINT}`,
      raw: encodeSolanaAssetTerm('token-2022', PYUSD_MINT),
      decimals: 6,
    };

    const unsigned = buildSweep(id, check.anchor, [nativeAsset, tokenAsset], {
      sender: SAMPLE_DEST,
      recentBlockhash: {
        blockhash: '11111111111111111111111111111111' as Blockhash,
        lastValidBlockHeight: 1000n,
      },
      assetDetails: [
        { asset: nativeAsset, amount: 1_000_000n, treasuryCanReceiveFee: true },
        {
          asset: tokenAsset,
          amount: 2_000_000n,
          treasuryCanReceiveFee: false,
          hookExtras: [{ address: USDC_MINT, isWritable: false }],
        },
      ],
    });

    const payload = unsigned.payload as SolanaUnsignedSweepPayload;
    expect(payload.version).toBe(0);
    expect(payload.instructions.length).toBe(2);
    expect(payload.v0Message).toBeDefined();
    expect(unsigned.summary.assets[0]).toEqual({
      asset: nativeAsset,
      amount: 1_000_000n,
      merchant: 995_000n,
      fee: 5_000n,
    });
    expect(unsigned.summary.assets[1]).toEqual({
      asset: tokenAsset,
      amount: 2_000_000n,
      merchant: 2_000_000n,
      fee: 0n,
    });

    const simulateTransaction = vi.fn<SolanaSimulationRpc['simulateTransaction']>(() =>
      Promise.resolve({
        value: { err: null, logs: ['Program success'], unitsConsumed: 6_734 },
      }),
    );
    const sim = await simulateSweep('AAAA', { simulateTransaction });
    expect(simulateTransaction).toHaveBeenCalledExactlyOnceWith('AAAA', {
      commitment: 'confirmed',
      encoding: 'base64',
      sigVerify: false,
      replaceRecentBlockhash: true,
    });
    expect(sim).toEqual({
      ok: true,
      err: null,
      logs: ['Program success'],
      unitsConsumed: 6_734n,
    });
  });

  describe('buildSweep token account', () => {
    const DEPOSIT_TOKEN_ACCOUNT_INDEX = 2;
    const tokenAsset: AssetRef = {
      caip19: `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/token:${USDC_MINT}`,
      raw: encodeSolanaAssetTerm('token', USDC_MINT),
      decimals: 6,
    };
    const nativeAsset: AssetRef = {
      caip19: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp/slip44:501',
      raw: null,
      decimals: 9,
    };

    async function verifiedId() {
      const id = makeSolanaId();
      const check = await solanaAdapter.checkAnchor(id, { reader: makeFixtureReader() });
      if (check.status !== 'verified') {
        throw new Error(`anchor check returned ${check.status}`);
      }
      return { id, check };
    }

    async function sweepInstructions(asset: AssetRef, tokenAccount?: string) {
      const { id, check } = await verifiedId();
      const unsigned = buildSweep(id, check.anchor, [asset], {
        sender: SAMPLE_DEST,
        assetDetails: [
          { asset, amount: 1_000_000n, ...(tokenAccount === undefined ? {} : { tokenAccount }) },
        ],
      });
      const deposit = await solanaAdapter.deriveDeposit(id, check.anchor);
      return {
        deposit,
        instructions: (unsigned.payload as SolanaUnsignedSweepPayload).instructions,
      };
    }

    it('defaults to the deposit ATA', async () => {
      const { deposit, instructions } = await sweepInstructions(tokenAsset);
      const ata = deriveSolanaAta(
        deposit.raw,
        parseSolanaAddress(TOKEN_PROGRAM_ID),
        parseSolanaAddress(USDC_MINT),
      );
      expect(instructions[0]?.accounts?.[DEPOSIT_TOKEN_ACCOUNT_INDEX]).toEqual({
        address: ata.address,
        role: AccountRole.WRITABLE,
      });
    });

    it('uses the token account given for the asset and changes no other account', async () => {
      const byDefault = await sweepInstructions(tokenAsset);
      const { instructions } = await sweepInstructions(tokenAsset, OTHER_PROGRAM_ID);
      const expected = [...(byDefault.instructions[0]?.accounts ?? [])];
      expected[DEPOSIT_TOKEN_ACCOUNT_INDEX] = {
        address: address(OTHER_PROGRAM_ID),
        role: AccountRole.WRITABLE,
      };
      expect(instructions[0]?.accounts).toMatchObject(
        expected.map(({ address: account, role }) => ({ address: account, role })),
      );
    });

    it('refuses a token account for the native coin', async () => {
      await expect(sweepInstructions(nativeAsset, OTHER_PROGRAM_ID)).rejects.toThrow(
        'A token account cannot be set for the native coin',
      );
    });

    it('refuses two assetDetails entries for one asset', async () => {
      const { id, check } = await verifiedId();
      expect(() =>
        buildSweep(id, check.anchor, [tokenAsset], {
          sender: SAMPLE_DEST,
          assetDetails: [
            { asset: tokenAsset, amount: 100n },
            { asset: tokenAsset, amount: 200n, tokenAccount: OTHER_PROGRAM_ID },
          ],
        }),
      ).toThrow(new RangeError(`Duplicate assetDetails entry for ${tokenAsset.caip19}`));
    });

    it('refuses an asset listed twice', async () => {
      const { id, check } = await verifiedId();
      expect(() =>
        buildSweep(id, check.anchor, [tokenAsset, tokenAsset], {
          sender: SAMPLE_DEST,
          assetDetails: [{ asset: tokenAsset, amount: 100n }],
        }),
      ).toThrow(new RangeError(`Duplicate asset ${tokenAsset.caip19}`));
    });
  });

  describe('decodeSolanaTokenAccount', () => {
    const data = encodeTokenAccount({ mint: USDC_MINT, owner: SAMPLE_DEST, amount: 42n });

    function account(bytes: Uint8Array, owner: string = TOKEN_PROGRAM_ID): SolanaAccountInfo {
      return { lamports: 2_039_280n, owner, executable: false, data: bytes };
    }

    function withByte(bytes: Uint8Array, offset: number, value: number): Uint8Array {
      const copy = bytes.slice();
      copy[offset] = value;
      return copy;
    }

    it.each([TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID])('decodes an account of %s', (tokenProgram) => {
      expect(decodeSolanaTokenAccount(account(data, tokenProgram))).toEqual({
        mint: USDC_MINT,
        owner: SAMPLE_DEST,
        amount: 42n,
      });
    });

    it('decodes a Token-2022 account with extensions', () => {
      const extended = encodeTokenAccount({
        mint: PYUSD_MINT,
        owner: SAMPLE_DEST,
        amount: 7n,
        tlv: new Uint8Array(12),
      });
      expect(decodeSolanaTokenAccount(account(extended, TOKEN_2022_PROGRAM_ID))).toMatchObject({
        mint: PYUSD_MINT,
        amount: 7n,
      });
    });

    it('decodes a frozen account', () => {
      expect(decodeSolanaTokenAccount(account(withByte(data, 108, 2)))).toMatchObject({
        amount: 42n,
      });
    });

    const extendedMint = new Uint8Array(200);
    extendedMint[108] = 1;
    extendedMint[165] = 1;
    const multisig = new Uint8Array(355);
    multisig[108] = 1;
    multisig[165] = 2;

    it.each([
      ['an account of another program', account(data, SYSTEM_PROGRAM_ID)],
      ['an uninitialized account', account(withByte(data, 108, 0))],
      ['an unknown account state', account(withByte(data, 108, 3))],
      ['a short account', account(data.subarray(0, 164))],
      ['a Token-2022 mint with extensions', account(extendedMint, TOKEN_2022_PROGRAM_ID)],
      ['a multisig', account(multisig, TOKEN_2022_PROGRAM_ID)],
    ])('returns null for %s', (_name, info) => {
      expect(decodeSolanaTokenAccount(info)).toBeNull();
    });
  });

  it('keeps @zkpay/family-solana root bundle strictly free of @solana/kit and ./sweep (D-174)', async () => {
    const result = await esbuild.build({
      entryPoints: [path.join(PACKAGE_DIR, 'src', 'index.ts')],
      bundle: true,
      format: 'esm',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      metafile: true,
      write: false,
      external: ['@zkpay/core', '@zkpay/core/adapter-internal'],
    });
    const inputs = Object.keys(result.metafile.inputs);
    for (const file of inputs) {
      expect(file).not.toContain('@solana/kit');
      expect(file).not.toContain('@solana-program');
      expect(file).not.toContain('/sweep.ts');
      expect(file).not.toContain('/generated/');
    }
  });
});
