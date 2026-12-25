import { CORE_TERM_TAGS, FAMILY_CODES, encodeId, type IdFields } from '@zkpay/core';
import { hexToBytes } from '@zkpay/core/bytes';
import { schemeConstants } from '@zkpay/sdk/evm';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { MERCHANT as SOLANA_MERCHANT, makeSolanaId } from '../../../sdk/test/solana/payment.js';
import { MERCHANT as SUI_MERCHANT, USDC_TYPE, makeSuiId } from '../../../sdk/test/sui/payment.js';
import { runCli } from '../../test/io.js';

/** The worked example of the specification. */
const EXAMPLE =
  'zkpay1qgqszq3pq522rgdp5xs6rgdp5xs6rgdp5xs6rgdp5xs3gyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3r8e6ds09klfqfz4xrslsnexhkyspzjpntz0u6mkmdcy0f37r948hrd2tmgpfzvpqgp04uyqqxprf2kusquua06c';
const LAST_DATE = 253_402_300_799;

const BASE: IdFields = {
  family: FAMILY_CODES.eip155,
  scheme: 1,
  networkRef: hexToBytes('2105'),
  anchor: schemeConstants().factoryBytes,
  destination: new Uint8Array(20).fill(0x11),
  nonce: new Uint8Array(16).fill(0xab),
  terms: [],
};

async function show(id: string) {
  const { exitCode, json } = await runCli(['show', id, '--json']);
  expect(exitCode).toBe(0);
  return json as Readonly<Record<string, unknown>>;
}

const withExpiry = (seconds: bigint): string => {
  const value = hexToBytes(seconds.toString(16).padStart(16, '0')).filter(
    (byte, index, bytes) => byte !== 0 || bytes.slice(0, index).some((before) => before !== 0),
  );
  return encodeId({ ...BASE, terms: [{ tag: CORE_TERM_TAGS.quoteExpiry, value }] });
};

describe('zkpay-recover show', () => {
  let fetch: Mock;

  beforeEach(() => {
    fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows everything that the example of the specification holds', async () => {
    expect(await show(EXAMPLE)).toEqual({
      format: 2,
      scheme: 'eip155/1',
      family: 'eip155',
      familyCode: 1,
      familyKnown: true,
      schemeKnown: true,
      payable: true,
      network: 'eip155:8453',
      networkRef: '0x2105',
      anchor: '0xA1A1a1a1A1A1A1A1A1a1a1a1a1a1A1A1a1A1a1a1',
      destination: '0x1111111111111111111111111111111111111111',
      nonce: '0x9f3a6c1e5b7d2048aa61c3f09e4d7b12',
      digest: '3f0600fcc50ceefd8f341971433bba95c028b157c678c103e8af2fc4e8466437',
      ref: '7W301-Z651K',
      terms: {
        asset: 'eip155:8453/erc20:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
        amount: '100000000',
        quoteExpiry: '2026-01-01T00:00:00.000Z',
        quoteExpirySeconds: '1767225600',
      },
      unknownTerms: [],
      offlineAnchor: { status: 'unsupported', reason: 'anchor-mismatch' },
    });
  });

  it('prints the same as text', async () => {
    const { out } = await runCli(['show', EXAMPLE]);
    expect(out).toContain('Payment Ref: 7W301-Z651K');
    expect(out).toContain('Amount:      100000000');
    expect(out).toContain('Quote Exp:   2026-01-01T00:00:00.000Z');
  });

  it('proves the contract of an EVM payment without an RPC', async () => {
    expect(await show(encodeId(BASE))).toMatchObject({
      offlineAnchor: { status: 'verified', source: 'offline' },
      terms: { asset: 'eip155:8453/slip44:60', amount: null, quoteExpiry: null },
    });
  });

  it('reads a payment on Solana and on Sui', async () => {
    expect(await show(encodeId(makeSolanaId().fields))).toMatchObject({
      scheme: 'solana/1',
      destination: SOLANA_MERCHANT,
      offlineAnchor: { status: 'unchecked', reason: 'no-reader' },
    });
    expect(await show(encodeId(makeSuiId({ coinType: USDC_TYPE }).fields))).toMatchObject({
      scheme: 'sui/1',
      network: 'sui:testnet',
      destination: SUI_MERCHANT,
      terms: { asset: `sui:testnet/coin:${encodeURIComponent(USDC_TYPE)}` },
    });
  });

  it('takes a checkout link', async () => {
    expect(await show(`https://pay.example.test/p/${EXAMPLE}`)).toMatchObject({ ref: '7W301-Z651K' });
  });

  it.each([
    [BigInt(LAST_DATE), '9999-12-31T23:59:59.000Z'],
    [BigInt(LAST_DATE) + 1n, null],
    [2n ** 64n - 1n, null],
  ])('shows an expiry of %s seconds as the date %s', async (seconds, quoteExpiry) => {
    expect(await show(withExpiry(seconds))).toMatchObject({
      terms: { quoteExpiry, quoteExpirySeconds: String(seconds) },
    });
  });

  it('shows a term that it does not know', async () => {
    const id = encodeId({ ...BASE, terms: [{ tag: 0xff, value: Uint8Array.of(1) }] });
    expect(await show(id)).toMatchObject({
      payable: false,
      unknownTerms: [{ tag: 0xff, valueHex: '0x01', mustUnderstand: true }],
    });
  });

  it('shows a family and a contract version that it does not know', async () => {
    const unknownFamily = encodeId({ ...BASE, family: 0x01_00 });
    const unknownScheme = encodeId({ ...BASE, scheme: 9 });
    expect(await show(unknownFamily)).toMatchObject({
      family: '0x100',
      familyKnown: false,
      network: '0x2105',
      destination: `0x${'11'.repeat(20)}`,
      terms: { asset: 'native' },
    });
    expect(await show(unknownScheme)).toMatchObject({ scheme: 'eip155/9', schemeKnown: false });
  });

  it.each(['not an id', EXAMPLE.slice(0, -1), 'https://pay.example.test/p/'])(
    'refuses %s with the exit code of a wrong id',
    async (text) => {
      const { exitCode, json } = await runCli(['show', text, '--json']);
      expect(exitCode).toBe(2);
      expect(json).toMatchObject({ exitCode: 2, error: expect.any(String) as string });
    },
  );
});
