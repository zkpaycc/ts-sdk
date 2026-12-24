import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AddressError,
  CORE_TERM_TAGS,
  DESTINATION_REFUSAL_CODES,
  FAMILY_CODES,
  UnsupportedAnchorError,
  createAdapterSet,
  decodeId,
  digest,
  encodeId,
  fromCaip2,
  type AssetRef,
  type DecodedId,
  type Eip155Reader,
  type Term,
  type VerifiedAnchor,
} from '@zkpay/core';
import { defineAdapterConformanceSuite } from '@zkpay/core/testing';
import * as esbuild from 'esbuild';
import {
  concat,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getContractAddress,
  parseAbi,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bytesToHex,
  decodeMulticall3Aggregate3,
  encodeBalanceOfCalldata,
  encodeGetEthBalanceCalldata,
  encodeMulticall3Aggregate3,
  hexToBytes,
} from './crypto.js';
import {
  FAMILY_EVM_CODE,
  FAMILY_EVM_FAMILY,
  FAMILY_EVM_PACKAGE_NAME,
  FAMILY_EVM_SCHEMES,
  MULTICALL3_ADDRESS,
  createEip155Reader,
  deriveEip155DepositRaw,
  eip155Adapter,
  expectedDepositRuntime,
  formatEip55Address,
  parseEip55Address,
  schemeConstants,
} from './index.js';
import { EIP155_1_SCHEME } from './schemes/eip155-1.gen.js';
import {
  EIP155_1_FACTORY_INITCODE,
  ZKPAY_DEPOSIT_FACTORY_ABI,
  buildDeployFactoryTx,
  buildSweep,
  computeEip155Fee,
  simulateSweep,
  type EvmUnsignedSweepPayload,
} from './sweep.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = path.resolve(THIS_DIR, '..');

function makeByteFill(len: number, fill: number): Uint8Array {
  return new Uint8Array(len).fill(fill);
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

function mustNetworkRef(caip2: string): Uint8Array {
  const parsed = fromCaip2(caip2);
  if (parsed === undefined) {
    throw new Error(`Invalid CAIP-2 in test fixture: ${caip2}`);
  }
  return parsed.networkRef;
}

function makeEvmId(opts?: {
  readonly network?: string;
  readonly scheme?: number;
  readonly anchor?: Uint8Array;
  readonly destination?: Uint8Array;
  readonly nonce?: Uint8Array;
  readonly asset?: Uint8Array;
  readonly amount?: bigint;
}): DecodedId {
  const constants = schemeConstants();
  const networkRef = mustNetworkRef(opts?.network ?? 'eip155:8453');
  const terms: Term[] = [];
  if (opts?.asset !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.asset, value: opts.asset });
  }
  if (opts?.amount !== undefined) {
    terms.push({ tag: CORE_TERM_TAGS.amount, value: encodeMinimalUint(opts.amount) });
  }

  const text = encodeId({
    family: FAMILY_CODES.eip155,
    scheme: opts?.scheme ?? 1,
    networkRef,
    anchor: opts?.anchor ?? constants.factoryBytes,
    destination: opts?.destination ?? parseEip55Address('0x70997970C51812dc3A010C7d01b50e0d17dc79C8'),
    nonce: opts?.nonce ?? makeByteFill(16, 0x2a),
    terms,
  });
  return decodeId(text);
}

describe('@zkpay/family-evm core conformance', () => {
  const constants = schemeConstants();
  const flippedAnchor = constants.factoryBytes.slice();
  flippedAnchor[0] = (flippedAnchor[0] ?? 0) ^ 0x01;

  defineAdapterConformanceSuite(
    { it },
    {
      adapter: eip155Adapter,
      validId: makeEvmId({ network: 'eip155:8453' }),
      otherId: makeEvmId({ network: 'eip155:1' }),
      invalidAnchorId: makeEvmId({ anchor: flippedAnchor }),
      validAddresses: [
        {
          text: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
          network: mustNetworkRef('eip155:8453'),
          canonicalText: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        },
        {
          text: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
          network: mustNetworkRef('eip155:1'),
          canonicalText: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        },
        {
          text: '0x70997970C51812DC3A010C7D01B50E0D17DC79C8',
          network: mustNetworkRef('eip155:10'),
          canonicalText: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        },
      ],
      invalidAddresses: [
        { text: 'not-an-address', expectedCode: 'ADDRESS_SHAPE' },
        { text: '0x1234', expectedCode: 'ADDRESS_SHAPE' },
        { text: '70997970C51812dc3A010C7d01b50e0d17dc79C8', expectedCode: 'ADDRESS_SHAPE' },
        { text: '0x70997970c51812dc3A010C7d01b50e0d17dc79C8', expectedCode: 'ADDRESS_CHECKSUM' },
        { text: '0x0000000000000000000000000000000000000000', expectedCode: 'ADDRESS_ZERO' },
      ],
    },
  );

  it('registers cleanly in createAdapterSet and exports package constants', () => {
    expect(FAMILY_EVM_PACKAGE_NAME).toBe('@zkpay/family-evm');
    expect(FAMILY_EVM_FAMILY).toBe('eip155');
    expect(FAMILY_EVM_CODE).toBe(FAMILY_CODES.eip155);
    expect(FAMILY_EVM_SCHEMES).toEqual([1]);

    const set = createAdapterSet([eip155Adapter]);
    const id = makeEvmId();
    expect(set.forId(id)).toBe(eip155Adapter);
  });
});

describe('@zkpay/family-evm derivation & scheme constants', () => {
  it('matches the 04-contracts/evm.md dummy formula check exactly', () => {
    const impl = makeByteFill(20, 0x11);
    const dest = makeByteFill(20, 0x22);
    const factory = makeByteFill(20, 0x33);
    const idDigest = makeByteFill(32, 0x44);

    const raw = deriveEip155DepositRaw(factory, impl, dest, idDigest);
    // Exact EIP-55 checksum confirmed by both Foundry `cast to-check-sum-address` and `viem` `getAddress`
    expect(formatEip55Address(raw)).toBe('0x7e55C921bF5146Fa41C81F8fcE3019b3bC3187D1');
  });

  it('matches viem getContractAddress across 500 pseudorandom tuples (D-174)', () => {
    for (let i = 0; i < 500; i += 1) {
      const factory = makeSeededBytes(i * 4 + 1, 20);
      const impl = makeSeededBytes(i * 4 + 2, 20);
      const dest = makeSeededBytes(i * 4 + 3, 20);
      const idDigest = makeSeededBytes(i * 4 + 4, 32);

      const pureAddr = formatEip55Address(deriveEip155DepositRaw(factory, impl, dest, idDigest));
      const bytecode = concat([
        EIP155_1_SCHEME.depositCreationPrefix,
        EIP155_1_SCHEME.runtimeHead,
        bytesToHex(impl) as Hex,
        EIP155_1_SCHEME.runtimeMid,
        bytesToHex(dest) as Hex,
      ]);
      const viemAddr = getContractAddress({
        opcode: 'CREATE2',
        from: bytesToHex(factory) as Address,
        salt: bytesToHex(idDigest) as Hex,
        bytecode,
      });

      expect(pureAddr).toBe(viemAddr);
    }
  });

  it('computes draft eip155/1 factory & implementation addresses from committed initcode hashes', () => {
    const c = schemeConstants();
    expect(c.scheme).toBe(1);
    expect(c.status).toBe('draft');
    expect(c.factory).toBe('0x7226662bFF074F0E23B1af96D2c9f101921d3CA6');
    expect(c.implementation).toBe('0x6c21DA1E9A0C4E6d13E044B54e54436EBf7c276e');
    expect(c.saltFactory).toBe(
      '0x486283cf18b7f99d38f1b1e17765bcd495a5b34f6dd8f67e03f0115d4eef2a9b',
    );
    expect(c.feeGas).toBe(153_000);
    expect(c.feeOverhead).toBe(23_000);

    // Defensive copies on byte getters
    const copy1 = schemeConstants().factoryBytes;
    copy1[0] = (copy1[0] ?? 0) ^ 0xff;
    expect(schemeConstants().factory).toBe('0x7226662bFF074F0E23B1af96D2c9f101921d3CA6');
  });

  it('computes exact 71-byte expectedDepositRuntime and rejects unverified anchors', async () => {
    const id = makeEvmId();
    const check = await eip155Adapter.checkAnchor(id);
    expect(check.status).toBe('verified');
    if (check.status !== 'verified') return;

    const dest = id.fields.destination;
    const runtime = expectedDepositRuntime(check.anchor, dest);
    expect(runtime.length).toBe(71);
    expect(bytesToHex(runtime.slice(0, 16))).toBe(EIP155_1_SCHEME.runtimeHead);
    expect(formatEip55Address(runtime.slice(16, 36))).toBe(schemeConstants().implementation);
    expect(bytesToHex(runtime.slice(36, 51))).toBe(EIP155_1_SCHEME.runtimeMid);
    expect(bytesToHex(runtime.slice(51, 71))).toBe(bytesToHex(dest));

    // Unbranded fake anchor is rejected at runtime
    const fakeAnchor = {
      family: 'eip155',
      scheme: 1,
      anchor: schemeConstants().factoryBytes,
      network: id.fields.networkRef,
      source: 'offline',
      constants: { implementationBytes: schemeConstants().implementationBytes },
    } as unknown as VerifiedAnchor;
    expect(() => expectedDepositRuntime(fakeAnchor, dest)).toThrow(UnsupportedAnchorError);
    expect(() => expectedDepositRuntime(check.anchor, new Uint8Array(19))).toThrow(RangeError);
  });

  it('returns unsupported for unknown scheme and 1-byte flipped anchor', async () => {
    const unknownScheme = makeEvmId({ scheme: 2 });
    const schemeRes = await eip155Adapter.checkAnchor(unknownScheme);
    expect(schemeRes).toEqual({ status: 'unsupported', reason: 'unknown-scheme' });

    const badAnchor = schemeConstants().factoryBytes.slice();
    badAnchor[19] = (badAnchor[19] ?? 0) ^ 0x01;
    const anchorRes = await eip155Adapter.checkAnchor(makeEvmId({ anchor: badAnchor }));
    expect(anchorRes).toEqual({ status: 'unsupported', reason: 'anchor-mismatch' });
  });

  it('rejects bad address shapes on formatAddress', () => {
    expect(() => formatEip55Address(new Uint8Array(19))).toThrow(AddressError);
  });
});

describe('@zkpay/family-evm ERC-681 paymentRequest', () => {
  const usdcBase = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const usdcBytes = parseEip55Address(usdcBase);

  it('builds all 4 ERC-681 templates without ever including the payment id', async () => {
    const cases = [
      {
        label: 'native with amount',
        id: makeEvmId({ network: 'eip155:8453', amount: 123_456_789_000_000_000n }),
        expectUri: (dep: string) => `ethereum:${dep}@8453?value=123456789000000000`,
      },
      {
        label: 'native open amount',
        id: makeEvmId({ network: 'eip155:1' }),
        expectUri: (dep: string) => `ethereum:${dep}@1`,
      },
      {
        label: 'ERC-20 with amount',
        id: makeEvmId({ network: 'eip155:8453', asset: usdcBytes, amount: 25_000_000n }),
        expectUri: (dep: string) =>
          `ethereum:${usdcBase}@8453/transfer?address=${dep}&uint256=25000000`,
      },
      {
        label: 'ERC-20 open amount',
        id: makeEvmId({ network: 'eip155:8453', asset: usdcBytes }),
        expectUri: (dep: string) => `ethereum:${usdcBase}@8453/transfer?address=${dep}`,
      },
    ];

    for (const c of cases) {
      const check = await eip155Adapter.checkAnchor(c.id);
      if (check.status !== 'verified') throw new Error(`Anchor failed for ${c.label}`);
      const deposit = await eip155Adapter.deriveDeposit(c.id, check.anchor);
      const req = eip155Adapter.paymentRequest(c.id, deposit);

      expect(req.kind).toBe('uri');
      if (req.kind !== 'uri') continue;
      expect(req.address).toBe(deposit.address);
      expect(req.uri).toBe(c.expectUri(deposit.address));
      expect(req.uri).not.toContain('zkp1');
    }
  });
});

describe('@zkpay/family-evm readBalances & Multicall3 encoding', () => {
  const MULTICALL3_ABI = parseAbi([
    'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[] returnData)',
    'function getEthBalance(address addr) view returns (uint256 balance)',
    'function balanceOf(address account) view returns (uint256)',
  ]);

  const tokenA = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const tokenB = '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2';
  const assets: readonly AssetRef[] = [
    { caip19: 'eip155:8453/slip44:60', raw: null, decimals: 18 },
    { caip19: `eip155:8453/erc20:${tokenA}`, raw: parseEip55Address(tokenA), decimals: 6 },
    { caip19: `eip155:8453/erc20:${tokenB}`, raw: parseEip55Address(tokenB), decimals: 6 },
  ];

  it('matches viem Multicall3 aggregate3 ABI encoding and decoding byte-for-byte', () => {
    const owner = parseEip55Address('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
    const calls = [
      {
        target20: hexToBytes(MULTICALL3_ADDRESS),
        allowFailure: true,
        callData: encodeGetEthBalanceCalldata(owner),
      },
      {
        target20: parseEip55Address(tokenA),
        allowFailure: true,
        callData: encodeBalanceOfCalldata(owner),
      },
    ];

    const pureEncoded = bytesToHex(encodeMulticall3Aggregate3(calls));
    const viemEncoded = encodeFunctionData({
      abi: MULTICALL3_ABI,
      functionName: 'aggregate3',
      args: [
        [
          {
            target: MULTICALL3_ADDRESS,
            allowFailure: true,
            callData: encodeFunctionData({
              abi: MULTICALL3_ABI,
              functionName: 'getEthBalance',
              args: ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8'],
            }),
          },
          {
            target: tokenA,
            allowFailure: true,
            callData: encodeFunctionData({
              abi: MULTICALL3_ABI,
              functionName: 'balanceOf',
              args: ['0x70997970C51812dc3A010C7d01b50e0d17dc79C8'],
            }),
          },
        ],
      ],
    });
    expect(pureEncoded).toBe(viemEncoded);

    const encodedReturn = encodeAbiParameters(
      [
        {
          type: 'tuple[]',
          components: [
            { name: 'success', type: 'bool' },
            { name: 'returnData', type: 'bytes' },
          ],
        },
      ],
      [
        [
          {
            success: true,
            returnData: encodeAbiParameters([{ type: 'uint256' }], [12345n]),
          },
          {
            success: false,
            returnData: '0x',
          },
        ],
      ],
    );
    const decoded = decodeMulticall3Aggregate3(hexToBytes(encodedReturn));
    expect(decoded.length).toBe(2);
    expect(decoded[0]?.success).toBe(true);
    expect(decoded[1]?.success).toBe(false);
    expect(decoded[1]?.returnData.length).toBe(0);
  });

  it('batches via Multicall3 and caches getCode per reader instance', async () => {
    const id = makeEvmId();
    const check = await eip155Adapter.checkAnchor(id);
    if (check.status !== 'verified') throw new Error('expected verified');
    const deposit = await eip155Adapter.deriveDeposit(id, check.anchor);

    let getCodeCalls = 0;
    let ethCallCount = 0;

    const encodedReturn = encodeAbiParameters(
      [
        {
          type: 'tuple[]',
          components: [
            { name: 'success', type: 'bool' },
            { name: 'returnData', type: 'bytes' },
          ],
        },
      ],
      [
        [
          { success: true, returnData: encodeAbiParameters([{ type: 'uint256' }], [500_000n]) },
          { success: true, returnData: encodeAbiParameters([{ type: 'uint256' }], [25_000_000n]) },
          { success: false, returnData: '0x' },
        ],
      ],
    );

    const mockReader: Eip155Reader = {
      getBalance() {
        throw new Error('should not call getBalance when Multicall3 is active');
      },
      getCode(addr) {
        expect(addr).toBe(MULTICALL3_ADDRESS);
        getCodeCalls += 1;
        return Promise.resolve(new Uint8Array([0x60, 0x00]));
      },
      call(params) {
        expect(params.to).toBe(MULTICALL3_ADDRESS);
        ethCallCount += 1;
        return Promise.resolve(hexToBytes(encodedReturn));
      },
    };

    const first = await eip155Adapter.readBalances(deposit, assets, mockReader);
    const second = await eip155Adapter.readBalances(deposit, assets, mockReader);

    expect(getCodeCalls).toBe(1); // cached per reader instance
    expect(ethCallCount).toBe(2);
    expect(first.map((b) => b.amount)).toEqual([500_000n, 25_000_000n, 0n]);
    expect(second.map((b) => b.amount)).toEqual([500_000n, 25_000_000n, 0n]);
  });

  it('falls back to sequential calls when Multicall3 has no code', async () => {
    const id = makeEvmId();
    const check = await eip155Adapter.checkAnchor(id);
    if (check.status !== 'verified') throw new Error('expected verified');
    const deposit = await eip155Adapter.deriveDeposit(id, check.anchor);

    let getCodeCalls = 0;
    const mockReader: Eip155Reader = {
      getBalance() {
        return Promise.resolve(42n);
      },
      getCode() {
        getCodeCalls += 1;
        return Promise.resolve(new Uint8Array(0));
      },
      call(params) {
        if (params.to === tokenA) {
          return Promise.resolve(
            hexToBytes(encodeAbiParameters([{ type: 'uint256' }], [777n])),
          );
        }
        return Promise.reject(new Error('execution reverted'));
      },
    };

    const balances = await eip155Adapter.readBalances(deposit, assets, mockReader);
    await eip155Adapter.readBalances(deposit, assets, mockReader);
    expect(getCodeCalls).toBe(1);
    expect(balances.map((b) => b.amount)).toEqual([42n, 777n, 0n]);
  });
});

describe('@zkpay/family-evm createReader', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('names only the origin of the RPC URL on an HTTP error', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 401 })));
    const reader = createEip155Reader('https://rpc.example/v2/api-key?token=secret');
    await expect(reader.getChainId()).rejects.toThrow(
      new Error('HTTP 401 from https://rpc.example'),
    );
  });

  it('reports the HTTP status of an RPC URL that is relative to the page', async () => {
    vi.stubGlobal('location', { href: 'https://shop.example/checkout' });
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 401 })));
    await expect(createEip155Reader('/rpc').getChainId()).rejects.toThrow(
      new Error('HTTP 401 from https://shop.example'),
    );
  });

  it('refuses an RPC URL that fetch cannot request, without repeating it', () => {
    expect(() => createEip155Reader(['https://rpc.example', 'rpc.example/api-key'])).toThrow(
      new RangeError('RPC URL must be an http:// or https:// URL without a username or password'),
    );
  });
});

describe('@zkpay/family-evm checkDestination (unit)', () => {
  const dest = parseEip55Address('0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
  const net = mustNetworkRef('eip155:8453');

  function readerReturning(fn: () => Promise<Uint8Array>): Eip155Reader {
    return {
      getBalance: () => Promise.resolve(0n),
      getCode: () => Promise.resolve(new Uint8Array(0)),
      call: () => fn(),
    };
  }

  it('maps probe output 0x01 -> accepted, 0x00 -> refused, empty/error -> unchecked', async () => {
    expect(
      await eip155Adapter.checkDestination(
        dest,
        net,
        readerReturning(() => Promise.resolve(new Uint8Array([0x01]))),
      ),
    ).toEqual({ status: 'accepted' });

    expect(
      await eip155Adapter.checkDestination(
        dest,
        net,
        readerReturning(() => Promise.resolve(new Uint8Array([0x00]))),
      ),
    ).toEqual({ status: 'refused', code: DESTINATION_REFUSAL_CODES.eip155.rejectsNative });

    // RPC that silently ignores stateOverride returns empty 0x
    expect(
      await eip155Adapter.checkDestination(
        dest,
        net,
        readerReturning(() => Promise.resolve(new Uint8Array(0))),
      ),
    ).toEqual({ status: 'unchecked', reason: 'reader-failed' });

    // RPC returning JSON-RPC error for stateOverride
    expect(
      await eip155Adapter.checkDestination(
        dest,
        net,
        readerReturning(() => Promise.reject(new Error('state overrides not supported'))),
      ),
    ).toEqual({ status: 'unchecked', reason: 'reader-failed' });
  });
});

describe('@zkpay/family-evm/sweep unit tests', () => {
  it('matches spec/schemes/eip155-1.json sweep_abi selectors', () => {
    const sweepSelector = toFunctionSelector('sweep(address,bytes32,address[])');
    const sweepManySelector = toFunctionSelector('sweepMany((address,bytes32,address[])[])');

    const encodedSingle = encodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'sweep',
      args: [
        '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
        `0x${'11'.repeat(32)}`,
        ['0x0000000000000000000000000000000000000000'],
      ],
    });
    expect(encodedSingle.slice(0, 10)).toBe(sweepSelector);

    const encodedBatch = encodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      functionName: 'sweepMany',
      args: [
        [
          {
            destination: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
            digest: `0x${'22'.repeat(32)}`,
            assets: ['0x0000000000000000000000000000000000000000'],
          },
        ],
      ],
    });
    expect(encodedBatch.slice(0, 10)).toBe(sweepManySelector);
  });

  it('computes exact 50 bps ceil fee math across CON-02 edge cases', () => {
    expect(computeEip155Fee(0n)).toEqual({ merchant: 0n, fee: 0n });
    expect(computeEip155Fee(1n)).toEqual({ merchant: 0n, fee: 0n });
    expect(computeEip155Fee(2n)).toEqual({ merchant: 1n, fee: 1n });
    expect(computeEip155Fee(199n)).toEqual({ merchant: 198n, fee: 1n });
    expect(computeEip155Fee(200n)).toEqual({ merchant: 199n, fee: 1n });
    expect(computeEip155Fee(201n)).toEqual({ merchant: 199n, fee: 2n });
    expect(computeEip155Fee(1_000_000n)).toEqual({ merchant: 995_000n, fee: 5_000n });
    expect(computeEip155Fee(100_000_001n)).toEqual({ merchant: 99_500_000n, fee: 500_001n });

    // MAX_UINT256 must never overflow
    const maxUint256 = (1n << 256n) - 1n;
    const maxRes = computeEip155Fee(maxUint256);
    expect(maxRes.merchant + maxRes.fee).toBe(maxUint256);
    expect(maxRes.fee).toBe(maxUint256 / 200n + 1n);

    expect(() => computeEip155Fee(-1n)).toThrow(RangeError);
  });

  it('builds single sweep, sweepMany, deployFactoryTx, and simulates via reader', async () => {
    const id1 = makeEvmId({ nonce: makeByteFill(16, 0x01) });
    const id2 = makeEvmId({ nonce: makeByteFill(16, 0x02) });
    const c1 = await eip155Adapter.checkAnchor(id1);
    const c2 = await eip155Adapter.checkAnchor(id2);
    if (c1.status !== 'verified' || c2.status !== 'verified') throw new Error('expected verified');

    const usdc = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
    const nativeAsset: AssetRef = { caip19: 'eip155:8453/slip44:60', raw: null, decimals: 18 };
    const usdcAsset: AssetRef = {
      caip19: `eip155:8453/erc20:${usdc}`,
      raw: parseEip55Address(usdc),
      decimals: 6,
    };
    const assets: readonly AssetRef[] = [nativeAsset, usdcAsset];

    const single = await buildSweep(id1, c1.anchor, assets, {
      sender: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      balances: {
        'eip155:8453/slip44:60': 201n,
        [`eip155:8453/erc20:${usdc}`]: 1_000_000n,
      },
      feeLimits: { gasLimit: 250_000n },
    });

    const payload = single.payload as EvmUnsignedSweepPayload;
    expect(payload.to).toBe(schemeConstants().factory);
    expect(payload.value).toBe(0n);
    expect(payload.gasLimit).toBe(250_000n);
    expect(single.summary.assets[0]).toMatchObject({ amount: 201n, merchant: 199n, fee: 2n });
    expect(single.summary.assets[1]).toMatchObject({
      amount: 1_000_000n,
      merchant: 995_000n,
      fee: 5_000n,
    });

    const decodedSingle = decodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      data: payload.data,
    });
    expect(decodedSingle.functionName).toBe('sweep');
    expect(decodedSingle.args).toEqual([
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      bytesToHex(digest(id1.payload)),
      ['0x0000000000000000000000000000000000000000', usdc],
    ]);

    const batch = await buildSweep(id1, c1.anchor, [], {
      sender: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
      batch: [
        { id: id1, anchor: c1.anchor, assets },
        { id: id2, anchor: c2.anchor, assets: [nativeAsset] },
      ],
    });
    const decodedBatch = decodeFunctionData({
      abi: ZKPAY_DEPOSIT_FACTORY_ABI,
      data: (batch.payload as EvmUnsignedSweepPayload).data,
    });
    expect(decodedBatch.functionName).toBe('sweepMany');

    const deployTx = buildDeployFactoryTx('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');
    expect(deployTx.to).toBe(schemeConstants().nickProxy);
    expect(deployTx.data).toBe(
      `${schemeConstants().saltFactory}${EIP155_1_FACTORY_INITCODE.slice(2)}`,
    );

    const okSim = await simulateSweep(single, {
      getBalance: () => Promise.resolve(0n),
      getCode: () => Promise.resolve(new Uint8Array(0)),
      call: () => Promise.resolve(new Uint8Array(32)),
    });
    expect(okSim.ok).toBe(true);

    const failSim = await simulateSweep(single, {
      getBalance: () => Promise.resolve(0n),
      getCode: () => Promise.resolve(new Uint8Array(0)),
      call: () => Promise.reject(new Error('FeeGasTooLow')),
    });
    expect(failSim).toEqual({ ok: false, error: 'FeeGasTooLow' });
  });
});

describe('@zkpay/family-evm root bundle isolation (SDK-03)', () => {
  it('contains zero sweep.ts, eip155-1.initcode.gen.ts, abi.ts, or viem modules in esbuild metafile', async () => {
    const result = await esbuild.build({
      entryPoints: [path.join(PACKAGE_DIR, 'src', 'index.ts')],
      bundle: true,
      metafile: true,
      write: false,
      format: 'esm',
      platform: 'neutral',
      external: ['@noble/hashes', '@noble/hashes/*', '@zkpay/core', '@zkpay/core/*'],
    });

    const inputs = Object.keys(result.metafile.inputs);
    expect(inputs.length).toBeGreaterThan(0);

    for (const mod of inputs) {
      expect(mod).not.toContain('sweep');
      expect(mod).not.toContain('initcode.gen');
      expect(mod).not.toContain('abi.ts');
      expect(mod).not.toContain('viem');
    }

    const distIndexPath = path.join(PACKAGE_DIR, 'dist', 'index.js');
    if (fs.existsSync(distIndexPath)) {
      const distCode = fs.readFileSync(distIndexPath, 'utf8');
      expect(distCode).not.toMatch(/from\s+['"]viem/);
      expect(distCode).not.toMatch(/['"]viem['"]/);
      expect(distCode).not.toContain('EIP155_1_FACTORY_INITCODE');
      expect(distCode).not.toContain('sweepMany');
    }
  });
});
