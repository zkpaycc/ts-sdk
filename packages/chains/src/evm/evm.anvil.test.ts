import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  DESTINATION_REFUSAL_CODES,
  digest,
  type AssetRef,
  type SweepOutcome,
  type UnsignedSweep,
} from '@zkpay/core';
import { hexToBytes, toPrefixedHex } from '@zkpay/core/bytes';
import { encodeFunctionData, type Address, type RpcLog } from 'viem';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Anvil, FUNDED_ACCOUNT, HAS_ANVIL } from '../../test/evm/anvil.js';
import {
  MERCHANT,
  makeEvmPayment,
  nativeAsset,
  tokenAsset,
  type EvmPayment,
} from '../../test/evm/payment.js';
import {
  EIP7708_SYSTEM_ADDRESS,
  eip155Adapter,
  formatEip55Address,
  parseEip55Address,
  schemeConstants,
} from './index.js';
import { callInOrder } from './multicall.js';
import { decodePaymentReceipt } from './pay.js';
import { createEip155Reader, type FetchEip155Reader } from './reader.js';
import {
  ZKPAY_DEPOSIT_FACTORY_ABI,
  buildSweep,
  readSweepOutcome,
  simulateSweep,
  type EvmUnsignedSweepPayload,
} from './sweep.js';

const COIN = nativeAsset();
const ONE_COIN = 1_000_000_000_000_000_000n;
const REFUSES_COIN = '0x60006000fd';
const TAKES_COIN = '0x60006000a000';
const ANSWERS_TWO_WORDS = '0x60406000f3';
const TOKEN_THAT_TAKES_COIN = '0x60206000f3';
const TOKEN_THAT_REFUSES_COIN = '0x34156008575f5ffd5b60206000f3';
const REFUSES_ALL_BUT_COIN_WITH_ONE_WORD = '0x3460095760206000fd5b00';
const WRITES_60_SLOTS = '0x61003c5b808055600190038060035700';
const NICK_PROXY_CODE_HASH = '0x2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989';

let nextNonce = 0;
function newPayment(destination: string = MERCHANT): Promise<EvmPayment> {
  nextNonce += 1;
  return makeEvmPayment({ destination, nonce: new Uint8Array(16).fill(nextNonce) });
}

describe.skipIf(!HAS_ANVIL)('a sweep on a local EVM chain', () => {
  let chain: Anvil;
  let reader: FetchEip155Reader;
  let token: Address;
  let TOKEN: AssetRef;

  beforeAll(async () => {
    chain = await Anvil.start();
    await chain.deployFactory();
    await chain.installMulticall3();
    token = await chain.deployToken();
    TOKEN = tokenAsset(token);
  });
  beforeEach(() => {
    reader = createEip155Reader(chain.url);
  });
  afterAll(() => chain.stop());

  async function fund({ deposit }: EvmPayment, coin: bigint, tokens = 0n): Promise<void> {
    await chain.transact({ to: deposit.address, value: coin });
    if (tokens > 0n) await chain.mint(token, deposit.address, tokens);
  }

  function build({ id, anchor }: EvmPayment, assets: readonly AssetRef[]): Promise<UnsignedSweep> {
    return buildSweep(id, anchor, assets, { sender: FUNDED_ACCOUNT, reader });
  }

  async function send(unsigned: UnsignedSweep): Promise<SweepOutcome> {
    const { to, data } = unsigned.payload as EvmUnsignedSweepPayload;
    const { logs } = await chain.transact({ to, data });
    return readSweepOutcome(unsigned, logs as Parameters<typeof readSweepOutcome>[1]);
  }

  it('moves the coin and a token to the merchant and matches the summary and dry run', async () => {
    const payment = await newPayment();
    await fund(payment, ONE_COIN, 100_000_001n);
    const before = await chain.coinBalance(MERCHANT);
    const unsigned = await build(payment, [COIN, TOKEN]);

    const simulation = await simulateSweep(unsigned, reader);
    const outcome = await send(unsigned);

    expect(outcome).toEqual({ swept: unsigned.summary.assets, unconfirmed: [] });
    expect(simulation).toEqual({ ok: true, outcome });
    expect((await chain.coinBalance(MERCHANT)) - before).toBe(995_000_000_000_000_000n);
    expect(await chain.tokenBalance(token, MERCHANT)).toBe(99_500_000n);
    expect(await chain.tokenBalance(token, schemeConstants().treasury)).toBe(500_001n);
  });

  it('shows before and after sending that a destination refuses the coin', async () => {
    const refusing = '0x000000000000000000000000000000000000dEaD';
    await chain.request('anvil_setCode', [refusing, REFUSES_COIN]);
    const payment = await newPayment(refusing);
    await fund(payment, ONE_COIN, 1_000n);
    const unsigned = await build(payment, [COIN, TOKEN]);

    const simulation = await simulateSweep(unsigned, reader);
    const outcome = await send(unsigned);

    expect(outcome).toEqual({
      swept: [{ asset: TOKEN, amount: 1_000n, merchant: 995n, fee: 5n }],
      unconfirmed: [{ asset: COIN, reason: 'payout-deferred' }],
    });
    expect(simulation).toEqual({ ok: true, outcome });
    expect(await chain.coinBalance(payment.deposit.address)).toBe(ONE_COIN);
  });

  it('reports no record for an asset that the deposit does not hold', async () => {
    const payment = await newPayment();
    await fund(payment, ONE_COIN);
    const unsigned = await build(payment, [COIN, TOKEN]);
    const unconfirmed = [{ asset: TOKEN, reason: 'no-record' }];

    await expect(simulateSweep(unsigned, reader)).resolves.toMatchObject({
      outcome: { unconfirmed },
    });
    await expect(send(unsigned)).resolves.toMatchObject({ unconfirmed });
  });

  it('shows that a sweep reverts when the destination uses up the gas', async () => {
    const expensive = '0x0000000000000000000000000000000000007703';
    await chain.request('anvil_setCode', [expensive, WRITES_60_SLOTS]);
    const payment = await newPayment(expensive);
    await fund(payment, ONE_COIN);
    const unsigned = await build(payment, [COIN]);
    const simulateWith = (gas: bigint) => simulateSweep(unsigned, reader, { gas });

    await expect(simulateWith(800_000n)).resolves.toEqual({
      ok: false,
      error: 'The sweep reverts with RanOutOfGas',
    });
    await expect(simulateWith(2_000_000n)).resolves.toMatchObject({
      ok: true,
      outcome: { unconfirmed: [] },
    });
  });

  const REJECTS_NATIVE = DESTINATION_REFUSAL_CODES.rejectsNative;
  const IS_TOKEN = DESTINATION_REFUSAL_CODES.isToken;

  it.each([
    ['accepts a wallet without code', '0x', undefined, 'eoa'],
    ['accepts a contract wallet', TAKES_COIN, undefined, 'contract'],
    ['accepts a wallet that delegates to one', '0xef01000000000000000000000000000000000000005afe', undefined, 'eoa'],
    ['accepts a contract that answers every call with two words', ANSWERS_TWO_WORDS, undefined, 'contract'],
    ['accepts a wallet that refuses anything else with one word', REFUSES_ALL_BUT_COIN_WITH_ONE_WORD, undefined, 'contract'],
    ['refuses a contract that takes no coin', REFUSES_COIN, REJECTS_NATIVE, 'contract'],
    ['refuses a wallet that delegates to one', '0xef0100000000000000000000000000000000000000dead', REJECTS_NATIVE, 'delegated'],
    ['refuses a token that takes the coin, as WETH does', TOKEN_THAT_TAKES_COIN, IS_TOKEN, 'contract'],
    ['refuses a token that takes no coin, as USDC does', TOKEN_THAT_REFUSES_COIN, IS_TOKEN, 'contract'],
  ])('%s as a destination', async (_label, code, refusal, accountKind) => {
    const destination = '0x0000000000000000000000000000000000007701';
    await chain.request('anvil_setCode', ['0x0000000000000000000000000000000000005afe', TAKES_COIN]);
    await chain.request('anvil_setCode', ['0x000000000000000000000000000000000000dEaD', REFUSES_COIN]);
    await chain.request('anvil_setCode', [destination, code]);

    await expect(
      eip155Adapter.checkDestination(parseEip55Address(destination), new Uint8Array(), reader),
    ).resolves.toEqual(
      refusal === undefined
        ? { status: 'accepted', accountKind }
        : { status: 'refused', code: refusal, accountKind },
    );
  });

  it('refuses a token that somebody deployed as a destination', async () => {
    await expect(
      eip155Adapter.checkDestination(parseEip55Address(token), new Uint8Array(), reader),
    ).resolves.toEqual({ status: 'refused', code: IS_TOKEN, accountKind: 'contract' });
  });

  it('derives 1,000 deposits like the factory', async () => {
    const samples = await Promise.all(
      Array.from({ length: 1_000 }, async (_, index) => {
        const sample = sha256(Uint8Array.of(index >> 8, index & 0xff));
        const destination = formatEip55Address(sample.slice(0, 20));
        const { id, deposit } = await makeEvmPayment({ destination, nonce: sample.slice(16) });
        const data = encodeFunctionData({
          abi: ZKPAY_DEPOSIT_FACTORY_ABI,
          functionName: 'depositAddress',
          args: [destination, toPrefixedHex(digest(id.payload))],
        });
        return { deposit, call: { target: schemeConstants().factoryBytes, data: hexToBytes(data) } };
      }),
    );
    const answers = await callInOrder(reader, samples.map(({ call }) => call));
    expect(answers.map(({ returnData }) => formatEip55Address(returnData.slice(12)))).toEqual(
      samples.map(({ deposit }) => deposit.address),
    );
  });
});

describe.skipIf(!HAS_ANVIL)('a dry run on a chain that is not ready', () => {
  let chain: Anvil;

  beforeAll(async () => {
    chain = await Anvil.start();
  });
  afterAll(() => chain.stop());

  async function simulate() {
    const payment = await newPayment();
    const unsigned = await buildSweep(payment.id, payment.anchor, [COIN], { sender: MERCHANT });
    return simulateSweep(unsigned, createEip155Reader(chain.url));
  }

  it('has the deployer that the factory needs and reports when the factory is missing', async () => {
    const code = await createEip155Reader(chain.url).getCode(schemeConstants().nickProxy);
    expect(toPrefixedHex(keccak_256(code))).toBe(NICK_PROXY_CODE_HASH);

    const error = `There is no zkpay factory at ${schemeConstants().factory} on this chain`;
    await expect(simulate()).resolves.toEqual({ ok: false, error });

    await chain.installMulticall3();
    await expect(simulate()).resolves.toEqual({ ok: false, error });
  });
});

describe.skipIf(!HAS_ANVIL)('a payment on a local chain with the rules of Glamsterdam', () => {
  let chain: Anvil;

  beforeAll(async () => {
    chain = await Anvil.start(undefined, 'amsterdam');
  });
  afterAll(() => chain.stop());

  it('leaves a log in the name of the EIP-7708 address, which a receipt counts as the coin', async () => {
    const { deposit } = await newPayment();

    const { logs } = await chain.transact({ to: deposit.address, value: ONE_COIN });

    expect(logs).toMatchObject([
      { address: EIP7708_SYSTEM_ADDRESS, data: `0x${ONE_COIN.toString(16).padStart(64, '0')}` },
    ]);
    const factory = schemeConstants().factory as Address;
    expect(decodePaymentReceipt(logs as RpcLog[], { factory }).transfers).toEqual([
      { to: deposit.address, asset: null, amount: ONE_COIN },
    ]);
  });
});
