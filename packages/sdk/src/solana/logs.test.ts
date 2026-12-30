import { base64 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { PROGRAM_ID } from '../../test/solana/cluster.js';
import { MERCHANT, USDC_MINT } from '../../test/solana/payment.js';
import { parseSolanaAddress } from './address.js';
import { parseSolanaLogLine, parseSolanaLogLines, parseSolanaLogsByCall } from './logs.js';
import { SYSTEM_PROGRAM_ID, TOKEN_PROGRAM_ID } from './programs.js';

const DIGEST = new Uint8Array(32).fill(0xd1);
const NATIVE = new Uint8Array(32);

function u64(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, true);
  return bytes;
}

function record(name: string, mint: Uint8Array, ...fields: readonly Uint8Array[]): string {
  const all = [
    new TextEncoder().encode(name),
    Uint8Array.of(1),
    mint,
    DIGEST,
    parseSolanaAddress(MERCHANT),
    ...fields,
  ];
  return `Program data: ${all.map((field) => base64.encode(field)).join(' ')}`;
}

const SWEPT = record('zkpay.swept', NATIVE, u64(995n), u64(5n), Uint8Array.of(0));
const DEFERRED = record('zkpay.deferred', NATIVE, u64(77n), Uint8Array.of(1));

function call(program: string, depth: number, ...inner: readonly string[]): readonly string[] {
  return [`Program ${program} invoke [${String(depth)}]`, ...inner, `Program ${program} success`];
}

describe('parseSolanaLogLine', () => {
  it('reads what the merchant and the treasury got', () => {
    expect(parseSolanaLogLine(SWEPT)).toEqual({
      kind: 'swept',
      version: 1,
      mint: SYSTEM_PROGRAM_ID,
      isNative: true,
      digestHex: `0x${'d1'.repeat(32)}`,
      destination: MERCHANT,
      merchantAmount: 995n,
      fee: 5n,
      feeTo: 'treasury',
    });
  });

  it('reads that the merchant got the fee as well', () => {
    const line = record(
      'zkpay.swept',
      parseSolanaAddress(USDC_MINT),
      u64(1_000n),
      u64(0n),
      Uint8Array.of(1),
    );
    expect(parseSolanaLogLine(line)).toMatchObject({
      mint: USDC_MINT,
      isNative: false,
      feeTo: 'destination',
    });
  });

  it.each([
    [1, 'destination-below-rent'],
    [2, 'deposit-token-account-frozen'],
    [3, 'destination-frozen'],
  ])('reads defer reason %i', (code, reason) => {
    const line = record('zkpay.deferred', NATIVE, u64(77n), Uint8Array.of(code));
    expect(parseSolanaLogLine(line)).toMatchObject({ kind: 'deferred', amountHeld: 77n, reason });
  });

  it.each([
    ['text of a program', 'Program log: hello'],
    ['data that is no base64', 'Program data: not-base64!!!'],
    ['data of another program', `Program data: ${base64.encode(DIGEST)}`],
    ['a tag that is no text', `Program data: ${base64.encode(Uint8Array.of(0xff, 0xfe))}`],
    ['a record of another kind', record('zkpay.other', NATIVE, u64(995n), u64(5n), Uint8Array.of(0))],
    ['a record with a field that is too short', SWEPT.replace(base64.encode(DIGEST), 'AA==')],
    ['a record with a field missing', SWEPT.split(' ').slice(0, -1).join(' ')],
    ['a record with a field too many', `${SWEPT} AA==`],
    ['an unknown fee receiver', record('zkpay.swept', NATIVE, u64(1n), u64(1n), Uint8Array.of(2))],
    ['an unknown defer reason', record('zkpay.deferred', NATIVE, u64(1n), Uint8Array.of(0))],
  ])('is null for %s', (_name, line) => {
    expect(parseSolanaLogLine(line)).toBeNull();
  });
});

describe('parseSolanaLogLines', () => {
  it('reads every record when no program is named', () => {
    expect(parseSolanaLogLines(call(TOKEN_PROGRAM_ID, 1, SWEPT))).toHaveLength(1);
  });

  it('reads what the named program wrote before and after it called another', () => {
    const logs = call(PROGRAM_ID, 1, SWEPT, ...call(TOKEN_PROGRAM_ID, 2), SWEPT);
    expect(parseSolanaLogLines(logs, PROGRAM_ID)).toHaveLength(2);
  });

  it.each([
    ['another program', call(TOKEN_PROGRAM_ID, 1, SWEPT)],
    [
      'a program that the named one called',
      call(PROGRAM_ID, 1, ...call(TOKEN_PROGRAM_ID, 2, SWEPT)),
    ],
    ['another program after the named one ended', [...call(PROGRAM_ID, 1), SWEPT]],
    [
      'another program after the named one failed',
      [
        `Program ${PROGRAM_ID} invoke [1]`,
        `Program ${PROGRAM_ID} failed: custom program error: 0x1`,
        SWEPT,
      ],
    ],
  ])('leaves out what %s wrote', (_name, logs) => {
    expect(parseSolanaLogLines(logs, PROGRAM_ID)).toEqual([]);
  });
});

describe('parseSolanaLogsByCall', () => {
  it('lists what each call of the named program wrote, even when it wrote nothing', () => {
    const logs = [
      ...call(PROGRAM_ID, 1),
      ...call(TOKEN_PROGRAM_ID, 1, SWEPT, ...call(PROGRAM_ID, 2, DEFERRED), SWEPT),
      ...call(PROGRAM_ID, 1, ...call(TOKEN_PROGRAM_ID, 2, DEFERRED), SWEPT),
    ];

    expect(parseSolanaLogsByCall(logs, PROGRAM_ID)).toMatchObject([
      [],
      [{ kind: 'deferred' }],
      [{ kind: 'swept' }],
    ]);
  });

  it('lists only the calls before the place where the log was cut off', () => {
    const logs = [...call(PROGRAM_ID, 1, SWEPT), 'Log truncated'];
    expect(parseSolanaLogsByCall(logs, PROGRAM_ID)).toHaveLength(1);
  });
});
