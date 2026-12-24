import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bcs } from '@mysten/sui/bcs';
import { deriveObjectID } from '@mysten/sui/utils';
import {
  AddressError,
  CORE_TERM_TAGS,
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  createAdapterSet,
  decodeId,
  digest,
  encodeId,
  type AssetRef,
  type DecodedId,
  type SuiPackageInfo,
  type SuiReader,
  type Term,
} from '@zkpay/core';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import { bytesToHex, decodeBase64Bytes, hexToBytes } from './crypto.js';
import {
  FAMILY_SUI_CODE,
  FAMILY_SUI_FAMILY,
  FAMILY_SUI_PACKAGE_NAME,
  FAMILY_SUI_SCHEMES,
  SUI_NATIVE_COIN_TYPE,
  chainIdentifierToNetworkRef,
  deriveSuiDepositRaw,
  formatSuiAddress,
  formatSuiPayNonce,
  parseRegistryPackageId,
  parseSuiAddress,
  patchMoveModuleSelfAddress,
  schemeConstants,
  suiAdapter,
  verifyPublishedSuiPackage,
} from './index.js';
import { SUI_1_SCHEME } from './schemes/sui-1.gen.js';
import {
  buildCreateRegistryTx,
  buildImmutablePublishTx,
  buildSweep,
  computeSuiFee,
  type SuiUnsignedSweepPayload,
} from './sweep.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = path.resolve(THIS_DIR, '..');

const MAINNET_CHAIN_ID_B58 = '4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S'; // first 4B = 35834a8a
const TESTNET_CHAIN_ID_B58 = '69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD'; // first 4B = 4c78adac
const MAINNET_REF = hexToBytes('35834a8a');
const TESTNET_REF = hexToBytes('4c78adac');

const SAMPLE_PACKAGE_ID = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SAMPLE_REGISTRY_ID = '0x1111111111111111111111111111111111111111111111111111111111111111';
const SAMPLE_DEST = '0x000000000000000000000000000000000000000000000000000000000000000d';
const USDC_SUI_TYPE =
  '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC';

const SAMPLE_REGISTRY_CONTENTS = new Uint8Array([
  ...parseSuiAddress(SAMPLE_REGISTRY_ID),
  ...parseSuiAddress(schemeConstants().treasury),
]);

const COMMITTED_MODULE = decodeBase64Bytes(SUI_1_SCHEME.modulesBase64[0] ?? '');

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

function makeSuiId(opts?: {
  readonly networkRef?: Uint8Array;
  readonly scheme?: number;
  readonly anchor?: Uint8Array;
  readonly destination?: Uint8Array;
  readonly nonce?: Uint8Array;
  readonly coinType?: string;
  readonly amount?: bigint;
}): DecodedId {
  const terms: Term[] = [];
  if (opts?.coinType !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.asset, value: new TextEncoder().encode(opts.coinType) });
  }
  if (opts?.amount !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(opts.amount) });
  }
  const text = encodeId({
    family: FAMILY_CODES.sui,
    scheme: opts?.scheme ?? 1,
    networkRef: opts?.networkRef ?? MAINNET_REF,
    anchor: opts?.anchor ?? parseSuiAddress(SAMPLE_REGISTRY_ID),
    destination: opts?.destination ?? parseSuiAddress(SAMPLE_DEST),
    nonce: opts?.nonce ?? new Uint8Array(16).fill(0x42),
    terms,
  });
  return decodeId(text);
}

function makeFixtureReader(overrides?: {
  readonly chainId?: string;
  readonly registryOwnerType?: string;
  readonly registryType?: string | null;
  readonly registryContents?: Uint8Array;
  readonly missingRegistry?: boolean;
  readonly pkg?: SuiPackageInfo | null;
  readonly throwOnRead?: boolean;
}): SuiReader {
  const patchedModule = patchMoveModuleSelfAddress(
    COMMITTED_MODULE,
    parseSuiAddress(SAMPLE_PACKAGE_ID),
  );
  const defaultPkg: SuiPackageInfo = {
    packageId: SAMPLE_PACKAGE_ID,
    modules: { deposit: patchedModule },
    immutable: true,
  };

  return {
    chainIdentifier() {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      return Promise.resolve(overrides?.chainId ?? MAINNET_CHAIN_ID_B58);
    },
    getObject(id: string) {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      if (id !== SAMPLE_REGISTRY_ID || overrides?.missingRegistry) {
        return Promise.resolve(null);
      }
      const type =
        overrides?.registryType === null
          ? undefined
          : (overrides?.registryType ?? `${SAMPLE_PACKAGE_ID}::deposit::Registry`);
      return Promise.resolve({
        objectId: SAMPLE_REGISTRY_ID,
        ...(type !== undefined ? { type } : {}),
        content: {
          ownerType: overrides?.registryOwnerType ?? 'Shared',
          contents: overrides?.registryContents ?? SAMPLE_REGISTRY_CONTENTS,
        },
      });
    },
    getPackage(id: string) {
      if (overrides?.throwOnRead) return Promise.reject(new Error('rpc down'));
      if (id !== SAMPLE_PACKAGE_ID) return Promise.resolve(null);
      return Promise.resolve(overrides?.pkg !== undefined ? overrides.pkg : defaultPkg);
    },
    listCoins() {
      return Promise.resolve([]);
    },
    getBalance() {
      return Promise.resolve({
        totalBalance: 30_000n,
        coinObjectsBalance: 10_000n,
        addressBalance: 20_000n,
      });
    },
  };
}

describe('@zkpay/family-sui core conformance', () => {
  const otherRegistry = parseSuiAddress(
    '0x2222222222222222222222222222222222222222222222222222222222222222',
  );

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: suiAdapter,
      validId: makeSuiId({ networkRef: MAINNET_REF }),
      otherId: makeSuiId({ networkRef: TESTNET_REF }),
      invalidAnchorId: makeSuiId({ anchor: otherRegistry }),
      reader: makeFixtureReader(),
      validAddresses: [
        {
          text: SAMPLE_DEST,
          network: MAINNET_REF,
          canonicalText: SAMPLE_DEST,
        },
        {
          text: '0xd',
          network: MAINNET_REF,
          canonicalText: SAMPLE_DEST,
        },
        {
          text: '0xABCDEF',
          network: TESTNET_REF,
          canonicalText: '0x0000000000000000000000000000000000000000000000000000000000abcdef',
        },
      ],
      invalidAddresses: [
        { text: 'not-a-sui-address', expectedCode: 'ADDRESS_SHAPE' },
        { text: '0x', expectedCode: 'ADDRESS_SHAPE' },
        { text: `0x${'a'.repeat(65)}`, expectedCode: 'ADDRESS_SHAPE' },
        { text: '0x0', expectedCode: 'ADDRESS_ZERO' },
        { text: `0x${'0'.repeat(64)}`, expectedCode: 'ADDRESS_ZERO' },
      ],
    },
  );

  it('registers cleanly in createAdapterSet and exports package constants', () => {
    expect(FAMILY_SUI_PACKAGE_NAME).toBe('@zkpay/family-sui');
    expect(FAMILY_SUI_FAMILY).toBe('sui');
    expect(FAMILY_SUI_CODE).toBe(FAMILY_CODES.sui);
    expect(FAMILY_SUI_SCHEMES).toEqual([1]);

    const set = createAdapterSet([suiAdapter]);
    expect(set.forId(makeSuiId())).toBe(suiAdapter);
    expect(schemeConstants().freezeListObjectId).toBe(
      '0x00000000000000000000000000000000000000000000000000000000000000cf',
    );
    expect(schemeConstants().accumulatorRootObjectId).toBe(
      '0x0000000000000000000000000000000000000000000000000000000000000acc',
    );
  });
});

describe('@zkpay/family-sui pure-JS Blake2b derivation & chainIdentifier', () => {
  it('matches the 04-contracts/sui.md golden vector exactly', () => {
    const reg = parseSuiAddress(SAMPLE_REGISTRY_ID);
    const dest = parseSuiAddress(SAMPLE_DEST);
    const dig = hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff');
    const derived = formatSuiAddress(deriveSuiDepositRaw(reg, dest, dig));
    expect(derived).toBe('0x14d6e163835272b6c0970e2f51fa71c6a7eea849e9750089705be99b69112f95');
  });

  it('matches @mysten/sui deriveObjectID across 500 pseudorandom tuples (D-174)', () => {
    for (let i = 0; i < 500; i += 1) {
      const reg = makeSeededBytes(i * 3 + 1, 32);
      reg[31] = (reg[31] ?? 0) | 1;
      const dest = makeSeededBytes(i * 3 + 2, 32);
      dest[31] = (dest[31] ?? 0) | 1;
      const dig = makeSeededBytes(i * 3 + 3, 32);

      const pure = formatSuiAddress(deriveSuiDepositRaw(reg, dest, dig));
      const key = new Uint8Array(64);
      key.set(dest, 0);
      key.set(dig, 32);
      const bcsKey = bcs.vector(bcs.u8()).serialize(Array.from(key)).toBytes();
      const mysten = deriveObjectID(formatSuiAddress(reg), 'vector<u8>', bcsKey);

      expect(pure).toBe(mysten);
    }
  });

  it('decodes Base58 GraphQL and hex gRPC chainIdentifier to 4-byte networkRef', () => {
    expect(bytesToHex(chainIdentifierToNetworkRef(MAINNET_CHAIN_ID_B58), false)).toBe('35834a8a');
    expect(bytesToHex(chainIdentifierToNetworkRef(TESTNET_CHAIN_ID_B58), false)).toBe('4c78adac');
    expect(bytesToHex(chainIdentifierToNetworkRef('35834a8a'), false)).toBe('35834a8a');
    expect(bytesToHex(chainIdentifierToNetworkRef('0x4c78adac'), false)).toBe('4c78adac');
  });

  it('rejects bad address length on formatSuiAddress', () => {
    expect(() => formatSuiAddress(new Uint8Array(31))).toThrow(AddressError);
  });
});

describe('@zkpay/family-sui checkAnchor & Move bytecode verification', () => {
  it('returns unchecked without reader or on reader failure', async () => {
    const id = makeSuiId();
    expect(await suiAdapter.checkAnchor(id)).toEqual({ status: 'unchecked', reason: 'no-reader' });
    expect(
      await suiAdapter.checkAnchor(id, { reader: makeFixtureReader({ throwOnRead: true }) }),
    ).toMatchObject({ status: 'unchecked', reason: 'reader-failed' });
  });

  it('detects unknown-scheme, network-mismatch, not-deployed, anchor-mismatch, not-immutable, and 1-byte code-mismatch', async () => {
    const validId = makeSuiId();

    expect(
      await suiAdapter.checkAnchor(makeSuiId({ scheme: 2 }), { reader: makeFixtureReader() }),
    ).toEqual({ status: 'unsupported', reason: 'unknown-scheme' });

    expect(
      await suiAdapter.checkAnchor(validId, {
        reader: makeFixtureReader({ chainId: TESTNET_CHAIN_ID_B58 }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'network-mismatch' });

    expect(
      await suiAdapter.checkAnchor(validId, {
        reader: makeFixtureReader({ missingRegistry: true }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'not-deployed' });

    expect(
      await suiAdapter.checkAnchor(validId, {
        reader: makeFixtureReader({ registryOwnerType: 'AddressOwner' }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });

    expect(
      await suiAdapter.checkAnchor(validId, {
        reader: makeFixtureReader({ registryType: `${SAMPLE_PACKAGE_ID}::other::NotRegistry` }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });

    const patched = patchMoveModuleSelfAddress(COMMITTED_MODULE, parseSuiAddress(SAMPLE_PACKAGE_ID));

    expect(
      await suiAdapter.checkAnchor(validId, {
        reader: makeFixtureReader({
          pkg: {
            packageId: SAMPLE_PACKAGE_ID,
            modules: { deposit: patched },
            immutable: false,
          },
        }),
      }),
    ).toEqual({ status: 'unsupported', reason: 'not-immutable' });

    // Flip 1 single byte in the Move bytecode -> must fail with code-mismatch
    const tampered = patched.slice();
    tampered[tampered.length - 10] = (tampered[tampered.length - 10] ?? 0) ^ 0x01;
    expect(
      verifyPublishedSuiPackage({
        packageId: SAMPLE_PACKAGE_ID,
        modules: { deposit: tampered },
        immutable: true,
      }),
    ).toEqual({ ok: false, reason: 'code-mismatch' });

    expect(parseRegistryPackageId('0x2::deposit::Registry')).toBe(
      '0x0000000000000000000000000000000000000000000000000000000000000002',
    );
    expect(parseRegistryPackageId('0x2::coin::Coin<0x2::sui::SUI>')).toBeNull();
  });
});

describe('@zkpay/family-sui sui:pay, readBalances, checkDestination', () => {
  it('builds sui:pay URIs with deterministic UUID nonce and no registry param, or bare address for open amount', async () => {
    const reader = makeFixtureReader();
    const fixedSui = makeSuiId({ amount: 500_000_000n });
    const fixedUsdc = makeSuiId({ coinType: USDC_SUI_TYPE, amount: 25_000_000n });
    const openId = makeSuiId();

    for (const sample of [fixedSui, fixedUsdc, openId]) {
      const check = await suiAdapter.checkAnchor(sample, { reader });
      if (check.status !== 'verified') throw new Error('expected verified');
      const deposit = await suiAdapter.deriveDeposit(sample, check.anchor);
      const req = suiAdapter.paymentRequest(sample, deposit);

      if (sample === openId) {
        expect(req).toEqual({ kind: 'address', address: deposit.address });
      } else {
        expect(req.kind).toBe('uri');
        if (req.kind !== 'uri') continue;
        expect(req.address).toBe(deposit.address);
        expect(req.uri).toContain(`sui:pay?receiver=${deposit.address}`);
        expect(req.uri).toContain(`nonce=${formatSuiPayNonce(digest(sample.payload))}`);
        expect(req.uri).not.toContain('registry=');
        expect(req.uri).not.toContain('zkpay1');
        if (sample === fixedSui) {
          expect(req.uri).toContain(`coinType=${encodeURIComponent(SUI_NATIVE_COIN_TYPE)}`);
        } else {
          expect(req.uri).toContain(`coinType=${encodeURIComponent(USDC_SUI_TYPE)}`);
        }
      }
    }
  });

  it('readBalances returns separate coin-objects and address-balance entries', async () => {
    const reader = makeFixtureReader();
    const id = makeSuiId();
    const check = await suiAdapter.checkAnchor(id, { reader });
    if (check.status !== 'verified') throw new Error('expected verified');
    const deposit = await suiAdapter.deriveDeposit(id, check.anchor);

    const suiAsset: AssetRef = { caip19: 'sui:mainnet/slip44:784', raw: null, decimals: 9 };
    const balances = await suiAdapter.readBalances(deposit, [suiAsset], reader);
    expect(balances).toEqual([
      { asset: suiAsset, amount: 10_000n, form: 'coin-objects' },
      { asset: suiAsset, amount: 20_000n, form: 'address-balance' },
    ]);
  });

  it('checkDestination accepts fresh address, refuses existing object id, and returns unchecked on error', async () => {
    const reader = makeFixtureReader();
    expect(
      await suiAdapter.checkDestination(parseSuiAddress(SAMPLE_DEST), MAINNET_REF, reader),
    ).toEqual({ status: 'accepted' });
    expect(
      await suiAdapter.checkDestination(parseSuiAddress(SAMPLE_REGISTRY_ID), MAINNET_REF, reader),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.sui.isObject });
    expect(
      await suiAdapter.checkDestination(
        parseSuiAddress(SAMPLE_DEST),
        MAINNET_REF,
        makeFixtureReader({ throwOnRead: true }),
      ),
    ).toEqual({ status: 'unchecked', reason: 'reader-failed' });
  });
});

describe('@zkpay/family-sui/sweep unit tests', () => {
  it('computes exact 50 bps ceil fee math matching CON-02 and D-139/D-166', () => {
    expect(computeSuiFee(0n)).toEqual({ merchant: 0n, fee: 0n });
    expect(computeSuiFee(1n)).toEqual({ merchant: 0n, fee: 0n });
    expect(computeSuiFee(2n)).toEqual({ merchant: 1n, fee: 1n });
    expect(computeSuiFee(199n)).toEqual({ merchant: 198n, fee: 1n });
    expect(computeSuiFee(200n)).toEqual({ merchant: 199n, fee: 1n });
    expect(computeSuiFee(201n)).toEqual({ merchant: 199n, fee: 2n });
    expect(computeSuiFee(10_001n)).toEqual({ merchant: 9_950n, fee: 51n });
    const maxU64 = 18_446_744_073_709_551_615n;
    expect(computeSuiFee(maxU64)).toEqual({
      merchant: 18_354_510_353_341_003_856n,
      fee: 92_233_720_368_547_759n,
    });
    expect(() => computeSuiFee(-1n)).toThrow(RangeError);
  });

  it('builds PTB calling sweep_coins and root-reading sweep_balance with FreezeList (0xcf) and AccumulatorRoot (0xacc)', async () => {
    const reader = makeFixtureReader();
    const id = makeSuiId();
    const check = await suiAdapter.checkAnchor(id, { reader });
    if (check.status !== 'verified') throw new Error('expected verified');

    const suiAsset: AssetRef = { caip19: 'sui:mainnet/slip44:784', raw: null, decimals: 9 };
    const unsigned = await buildSweep(id, check.anchor, [suiAsset], {
      sender: '0x000000000000000000000000000000000000000000000000000000000000beef',
      coinsByAsset: {
        [suiAsset.caip19]: [
          {
            coinObjectId: '0x000000000000000000000000000000000000000000000000000000000000c01a',
            version: '7',
            digest: '11111111111111111111111111111111',
            balance: 10_001n,
          },
        ],
      },
      addressBalancesByAsset: {
        [suiAsset.caip19]: 20_001n,
      },
      feeLimits: { gasBudget: 100_000_000n },
    });

    const payload = unsigned.payload as SuiUnsignedSweepPayload;
    expect(payload.packageId).toBe(SAMPLE_PACKAGE_ID);
    expect(payload.registryId).toBe(SAMPLE_REGISTRY_ID);
    expect(payload.sweepCoinsCalls).toBe(1);
    expect(payload.sweepBalanceCalls).toBe(1);
    expect(unsigned.summary.assets[0]).toEqual({
      asset: suiAsset,
      amount: 30_002n,
      merchant: 9_950n + 19_900n,
      fee: 51n + 101n,
    });

    const txData = payload.transaction.getData();
    expect(txData.commands.length).toBe(3); // MakeMoveVec + MoveCall(sweep_coins) + MoveCall(sweep_balance)

    const pubTx = buildImmutablePublishTx(
      '0x000000000000000000000000000000000000000000000000000000000000beef',
    );
    expect(pubTx.getData().commands.length).toBe(2); // Publish + MoveCall(0x2::package::make_immutable)
  });

  it('builds a create_registry call that sets the scheme treasury', () => {
    const { commands, inputs, sender } = buildCreateRegistryTx('0xbeef', SAMPLE_PACKAGE_ID).getData();

    expect(sender).toBe(formatSuiAddress(parseSuiAddress('0xbeef')));
    expect(commands).toEqual([
      expect.objectContaining({
        MoveCall: expect.objectContaining({
          package: SAMPLE_PACKAGE_ID,
          module: 'deposit',
          function: 'create_registry',
          arguments: [expect.objectContaining({ Input: 0 })],
        }) as unknown,
      }),
    ]);
    expect(inputs.map((input) => input.Pure?.bytes)).toEqual([
      Buffer.from(parseSuiAddress(schemeConstants().treasury)).toString('base64'),
    ]);
  });

  it.each(['0x0', 'not-an-id'])('refuses to build create_registry for package %s', (packageId) => {
    expect(() => buildCreateRegistryTx('0xbeef', packageId)).toThrow(AddressError);
  });
});

describe('@zkpay/family-sui root bundle isolation (SDK-07)', () => {
  it('contains zero @mysten/sui, sweep.ts, or grpc.ts modules in esbuild metafile', async () => {
    const result = await esbuild.build({
      entryPoints: [path.join(PACKAGE_DIR, 'src', 'index.ts')],
      bundle: true,
      metafile: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      external: ['@noble/hashes', '@noble/hashes/*', '@scure/base', '@zkpay/core', '@zkpay/core/*'],
    });

    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.length).toBeGreaterThan(0);

    for (const mod of inputs) {
      expect(mod).not.toContain('sweep');
      expect(mod).not.toContain('grpc');
      expect(mod).not.toContain('@mysten/sui');
    }

    const distIndexPath = path.join(PACKAGE_DIR, 'dist', 'index.js');
    if (fs.existsSync(distIndexPath)) {
      const distCode = fs.readFileSync(distIndexPath, 'utf8');
      expect(distCode).not.toMatch(/from\s+['"]@mysten\/sui/);
      expect(distCode).not.toMatch(/['"]@mysten\/sui['"]/);
    }
  });
});
