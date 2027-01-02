import { bcs } from '@mysten/sui/bcs';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeSuiNode } from '../../test/sui/fake-node.js';
import { PACKAGE_ID, REGISTRY_ID, USDC_TYPE } from '../../test/sui/payment.js';
import { normalizeSuiAddress } from './address.js';
import {
  decodeSuiCoinBalanceBcs,
  extractSuiCoinType,
  normalizeSuiCoinType,
} from './coin-type.js';
import {
  parseSuiFeesCollectedEvent,
  parseSuiSweptEvent,
  readSweptTotal,
} from './events.js';
import { createSuiGrpcReader } from './grpc.js';
import { subtractSuiPartyCoinDeltas } from './party.js';

const SweptBcs = bcs.struct('Swept', {
  registry: bcs.Address,
  deposit: bcs.Address,
  destination: bcs.Address,
  digest: bcs.byteVector(),
  coinType: bcs.string(),
  merchantAmount: bcs.u64(),
  feeAmount: bcs.u64(),
});

const FeesCollectedBcs = bcs.struct('FeesCollected', {
  registry: bcs.Address,
  coinType: bcs.string(),
  amount: bcs.u64(),
});

describe('Sui coin type helpers', () => {
  it('normalizes nested generic coin types and trims spaces', () => {
    const raw = '0xabc::pool::LP<0x2::sui::SUI, 0xa::usdc::USDC>';
    expect(normalizeSuiCoinType(raw)).toBe(
      `${normalizeSuiAddress('0xabc')}::pool::LP<${normalizeSuiAddress('0x2')}::sui::SUI,${normalizeSuiAddress('0xa')}::usdc::USDC>`,
    );
  });

  it('extracts T from 0x2::coin::Coin<T> and rejects non-coins', () => {
    expect(extractSuiCoinType('0x2::coin::Coin<0x2::sui::SUI>')).toBe(
      `${normalizeSuiAddress('0x2')}::sui::SUI`,
    );
    expect(extractSuiCoinType('0x2::balance::Balance<0x2::sui::SUI>')).toBeNull();
  });

  it('decodes u64 coin balance from 40-byte Coin BCS', () => {
    const bytes = new Uint8Array(40);
    new DataView(bytes.buffer).setBigUint64(32, 123_456_789n, true);
    expect(decodeSuiCoinBalanceBcs(bytes)).toBe(123_456_789n);
    expect(() => decodeSuiCoinBalanceBcs(bytes.subarray(0, 39))).toThrow(RangeError);
  });
});

describe('Sui pure-JS event parsers', () => {
  const deposit = `0x${'22'.repeat(32)}`;
  const destination = `0x${'33'.repeat(32)}`;
  const digest = Uint8Array.from({ length: 32 }, (_, i) => i);

  it('parses Swept and FeesCollected BCS payloads and sums swept totals with short package IDs', () => {
    const sweptBytes = SweptBcs.serialize({
      registry: REGISTRY_ID,
      deposit,
      destination,
      digest: [...digest],
      coinType: '0x2::sui::SUI',
      merchantAmount: 995n,
      feeAmount: 5n,
    }).toBytes();
    const parsedSwept = parseSuiSweptEvent(sweptBytes);
    expect(parsedSwept).toEqual({
      registry: normalizeSuiAddress(REGISTRY_ID),
      deposit,
      destination,
      digest,
      coinType: '0x2::sui::SUI',
      merchantAmount: 995n,
      feeAmount: 5n,
    });

    const shortPkg = `0x${PACKAGE_ID.slice(2).replace(/^0+/, '')}`;
    expect(
      readSweptTotal(
        [{ eventType: `${shortPkg}::deposit::Swept`, bcs: sweptBytes }],
        { packageId: PACKAGE_ID, deposit, coinType: `${normalizeSuiAddress('0x2')}::sui::SUI` },
      ),
    ).toBe(1_000n);

    const feesBytes = FeesCollectedBcs.serialize({
      registry: REGISTRY_ID,
      coinType: USDC_TYPE,
      amount: 42n,
    }).toBytes();
    expect(parseSuiFeesCollectedEvent(feesBytes)).toEqual({
      registry: normalizeSuiAddress(REGISTRY_ID),
      coinType: USDC_TYPE,
      amount: 42n,
    });
  });
});

describe('subtractSuiPartyCoinDeltas', () => {
  const addr = `0x${'44'.repeat(32)}`;
  const fullSui = `${normalizeSuiAddress('0x2')}::sui::SUI`;

  it('subtracts matching party coin deltas and preserves unmatched negated deltas', () => {
    const party = new Map<string, bigint>([
      [`${addr}|${fullSui}`, 300n],
      [`${addr}|${USDC_TYPE}`, 50n],
    ]);
    expect(
      subtractSuiPartyCoinDeltas([{ address: addr, coinType: '0x2::sui::SUI', amount: 1_000n }], party),
    ).toEqual([
      { address: addr, coinType: '0x2::sui::SUI', amount: 700n },
      { address: addr, coinType: USDC_TYPE, amount: -50n },
    ]);
  });
});

describe('createSuiGrpcReader failover', () => {
  const nodes: FakeSuiNode[] = [];

  afterEach(() => {
    while (nodes.length > 0) nodes.pop()?.close();
  });

  it('fails over to the next gRPC endpoint on TransportError', async () => {
    const down = await FakeSuiNode.start();
    const healthy = await FakeSuiNode.start();
    nodes.push(down, healthy);
    down.intercept = () => ({ status: 503 });

    const reader = createSuiGrpcReader([down.url, healthy.url], { network: 'testnet' });
    await expect(reader.chainIdentifier()).resolves.toBe(healthy.chain.chainIdentifier);
  });

  it('rejects an empty endpoint list', () => {
    expect(() => createSuiGrpcReader([])).toThrow(RangeError);
  });
});
