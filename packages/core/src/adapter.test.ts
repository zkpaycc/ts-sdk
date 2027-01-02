import { describe, expect, it } from 'vitest';
import { EXAMPLE_CODE, exampleAdapter, makeExampleId } from '../test/example-adapter.js';
import { paymentFields } from '../test/payment-fields.js';
import { createAdapterSet, hasSweepableBalance, totalBalance, type Balance } from './adapter.js';
import { decodePayload, encodePayload } from './id/payload.js';

describe('createAdapterSet', () => {
  const set = createAdapterSet([exampleAdapter]);

  it('finds an adapter by its family name and by its code', () => {
    expect([set.getByFamily('example'), set.getByCode(EXAMPLE_CODE)]).toEqual([
      exampleAdapter,
      exampleAdapter,
    ]);
  });

  it.each([
    ['example', true],
    [EXAMPLE_CODE, true],
    ['eip155', false],
    [0x01, false],
  ])('knows whether it has %s', (family, has) => {
    expect(set.has(family)).toBe(has);
  });

  it('lists its adapters', () => {
    expect(set.list()).toEqual([exampleAdapter]);
  });

  it('finds the adapter of a payment id', () => {
    expect(set.forId(makeExampleId())).toBe(exampleAdapter);
  });

  it('refuses an id of a scheme that the adapter does not know', () => {
    expect(() => set.forId(makeExampleId({ scheme: 2 }))).toThrow(
      expect.objectContaining({ code: 'UNSUPPORTED_SCHEME', family: 'example', scheme: 2 }),
    );
  });

  it('refuses an id of a family without an adapter', () => {
    const id = decodePayload(encodePayload(paymentFields('eip155')));
    expect(() => set.forId(id)).toThrow(
      expect.objectContaining({ code: 'UNSUPPORTED_FAMILY', family: 'eip155' }),
    );
  });

  it.each([
    ['name', { ...exampleAdapter, code: 0x0102 }],
    ['code', { ...exampleAdapter, family: 'other' }],
  ])('refuses two adapters with the same %s', (_what, second) => {
    expect(() => createAdapterSet([exampleAdapter, second])).toThrow(RangeError);
  });
});

describe('balance helpers', () => {
  const native = { caip19: 'sui:mainnet/slip44:784', raw: null, decimals: 9 };
  const token = { caip19: 'sui:mainnet/coin:0xabc::usdc::USDC', raw: Uint8Array.of(1), decimals: 6 };
  const balances: readonly Balance[] = [
    { asset: native, amount: 10n, parts: { coinObjects: 4n, addressBalance: 6n } },
    { asset: token, amount: 1n },
  ];

  it('sums all balances or only a matching caip19', () => {
    expect(totalBalance(balances)).toBe(11n);
    expect(totalBalance(balances, native.caip19)).toBe(10n);
    expect(totalBalance(balances, 'unknown')).toBe(0n);
  });

  it('checks sweepable threshold defaulting to MIN_SWEEPABLE_AMOUNT (2n)', () => {
    expect(hasSweepableBalance([{ asset: token, amount: 1n }])).toBe(false);
    expect(hasSweepableBalance([{ asset: token, amount: 2n }])).toBe(true);
    expect(hasSweepableBalance(balances)).toBe(true);
    expect(hasSweepableBalance(balances, 20n)).toBe(false);
  });
});
