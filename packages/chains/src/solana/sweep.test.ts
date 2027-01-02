import { AccountRole, createNoopSigner, address } from '@solana/kit';
import { digest, type AssetRef } from '@zkpay/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PROGRAM_ID, SolanaCluster } from '../../test/solana/cluster.js';
import {
  MERCHANT,
  PYUSD_MINT,
  SOL,
  USDC_MINT,
  hookAccounts,
  makeSolanaPayment,
  tokenAccountOf,
  tokenAsset,
  type SolanaPayment,
} from '../../test/solana/payment.js';
import { formatSolanaAddress, parseSolanaAddress } from './address.js';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './programs.js';
import { createSolanaRpcReader } from './reader.js';
import {
  ZkpayInstruction,
  buildSweep,
  parseZkpayInstruction,
  type SolanaSweepOptions,
  type SolanaUnsignedSweepPayload,
} from './sweep.js';

const SENDER = formatSolanaAddress(new Uint8Array(32).fill(0x51));
const OTHER = formatSolanaAddress(new Uint8Array(32).fill(0x55));
const DEPOSIT_TOKEN_ACCOUNT = 1;
const USDC = tokenAsset(USDC_MINT);
const PYUSD = tokenAsset(PYUSD_MINT, 'token-2022');

describe('buildSweep on Solana', () => {
  let cluster: SolanaCluster;
  let payment: SolanaPayment;

  beforeAll(async () => {
    cluster = await SolanaCluster.start();
    payment = await makeSolanaPayment(createSolanaRpcReader(cluster.url));
  });
  afterAll(() => {
    cluster.close();
  });

  function build(assets: readonly AssetRef[], options?: Partial<SolanaSweepOptions>) {
    const unsigned = buildSweep(payment.id, payment.anchor, assets, { sender: SENDER, ...options });
    return { ...unsigned, payload: unsigned.payload as SolanaUnsignedSweepPayload };
  }

  function accountsOf(options?: Partial<SolanaSweepOptions>, asset = USDC) {
    return build([asset], options).payload.instructions.at(-1)?.accounts ?? [];
  }

  it('has one instruction of the zkpay program for each asset', () => {
    const { payload } = build([SOL, USDC]);
    const instructions = payload.instructions
      .filter(({ programAddress }) => programAddress === PROGRAM_ID)
      .map((instruction) =>
        parseZkpayInstruction(instruction as Parameters<typeof parseZkpayInstruction>[0]),
      );

    expect(instructions).toMatchObject([
      {
        instructionType: ZkpayInstruction.SweepNative,
        programAddress: PROGRAM_ID,
        accounts: {
          deposit: { address: payment.deposit.address },
          destination: { address: MERCHANT },
        },
      },
      {
        instructionType: ZkpayInstruction.SweepToken,
        programAddress: PROGRAM_ID,
        accounts: { destination: { address: MERCHANT }, mint: { address: USDC_MINT } },
      },
    ]);
    for (const { data } of instructions) expect(data.digest).toEqual(digest(payment.id.payload));
  });

  it('opens the token account of the merchant in front of a token sweep', () => {
    const { instructions } = build([SOL, USDC]).payload;

    expect(instructions.map(({ programAddress }) => programAddress)).toEqual([
      PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID,
      PROGRAM_ID,
    ]);
    expect(instructions[1]).toEqual({
      programAddress: ASSOCIATED_TOKEN_PROGRAM_ID,
      accounts: [
        { address: SENDER, role: AccountRole.WRITABLE_SIGNER },
        { address: tokenAccountOf(MERCHANT, USDC_MINT), role: AccountRole.WRITABLE },
        { address: MERCHANT, role: AccountRole.READONLY },
        { address: USDC_MINT, role: AccountRole.READONLY },
        { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
        { address: TOKEN_PROGRAM_ID, role: AccountRole.READONLY },
      ],
      data: Uint8Array.of(1),
    });
  });

  it('says what the balances promise', () => {
    const assetDetails = [
      { asset: USDC, amount: 1_000_000n },
      { asset: SOL, amount: 201n },
    ];
    expect(build([SOL, USDC], { assetDetails }).summary).toEqual({
      deposit: payment.deposit.address,
      destination: MERCHANT,
      assets: [
        { asset: SOL, amount: 201n, merchant: 199n, fee: 2n },
        { asset: USDC, amount: 1_000_000n, merchant: 995_000n, fee: 5_000n },
      ],
    });
  });

  it('sweeps the associated token account', () => {
    expect(accountsOf()[DEPOSIT_TOKEN_ACCOUNT]).toEqual({
      address: tokenAccountOf(payment.deposit.address, USDC_MINT),
      role: AccountRole.WRITABLE,
    });
  });

  it('sweeps the token account that the caller names and changes no other account', () => {
    const assetDetails = [{ asset: USDC, amount: 1n, tokenAccount: OTHER }];
    const expected = accountsOf().with(DEPOSIT_TOKEN_ACCOUNT, {
      address: address(OTHER),
      role: AccountRole.WRITABLE,
    });
    expect(accountsOf({ assetDetails })).toEqual(expected);
  });

  it('names each hook account once and read-only', () => {
    const assetDetails = [{ asset: PYUSD, amount: 1n, hookExtras: [OTHER, MERCHANT, OTHER] }];
    expect(accountsOf({ assetDetails }, PYUSD).slice(accountsOf({}, PYUSD).length)).toEqual([
      { address: OTHER, role: AccountRole.READONLY },
      { address: MERCHANT, role: AccountRole.READONLY },
    ]);
  });

  it('takes the signer of the sender', () => {
    const sweeperSigner = createNoopSigner(address(SENDER));
    expect(build([USDC], { sweeperSigner }).payload.feePayer).toBe(sweeperSigner);
  });

  it.each([
    ['an asset twice', [USDC, USDC], {}, `Duplicate asset ${USDC.caip19}`],
    [
      'two entries for one asset',
      [USDC],
      {
        assetDetails: [
          { asset: USDC, amount: 1n },
          { asset: USDC, amount: 2n },
        ],
      },
      `Duplicate assetDetails entry for ${USDC.caip19}`,
    ],
    [
      'a token account for SOL',
      [SOL],
      { assetDetails: [{ asset: SOL, amount: 1n, tokenAccount: OTHER }] },
      'A token account cannot be set for the native coin',
    ],
    [
      'a hook of a classic mint',
      [USDC],
      { assetDetails: [{ asset: USDC, amount: 1n, hookExtras: hookAccounts(1) }] },
      'Only a Token-2022 mint can have a transfer hook',
    ],
    [
      'more hook accounts than the program takes',
      [PYUSD],
      { assetDetails: [{ asset: PYUSD, amount: 1n, hookExtras: hookAccounts(21) }] },
      'The program takes at most 20 hook accounts, not 21',
    ],
    [
      'the signer of another account',
      [USDC],
      { sweeperSigner: createNoopSigner(address(OTHER)) },
      'sweeperSigner has to sign for sender',
    ],
  ])('refuses %s', (_name, assets, options, message) => {
    expect(() => build(assets, options)).toThrow(new RangeError(message));
  });

  it('refuses an anchor that was verified for another program', async () => {
    const other = await makeSolanaPayment(createSolanaRpcReader(cluster.url));
    const anchor = { ...other.anchor, anchor: parseSolanaAddress(OTHER) };
    expect(() => buildSweep(payment.id, anchor, [SOL], { sender: SENDER })).toThrow(
      expect.objectContaining({ code: 'UNSUPPORTED_ANCHOR' }) as Error,
    );
  });
});
