import { encodeId } from '@zkpay/core';
import { schemeConstants } from '@zkpay/chains/evm';
import { numberToHex, type Address, type Hex } from 'viem';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Anvil, FUNDED_WALLET, HAS_ANVIL } from '../../../../chains/test/evm/anvil.js';
import { MERCHANT, makeEvmPayment, nativeAsset, tokenAsset } from '../../../../chains/test/evm/payment.js';
import {
  forwardTo,
  startJsonRpcServer,
  type JsonRpcCall,
  type JsonRpcReply,
  type JsonRpcServer,
} from '../../../../chains/test/json-rpc-server.js';
import { runCli, type Person } from '../../../test/io.js';

const COIN = nativeAsset();
const KEY = ['--key', 'env:SWEEPER_KEY'];
const WITH_KEY: Person = { env: { SWEEPER_KEY: FUNDED_WALLET.key } };
const EMPTY_WALLET_KEY = `0x${'5e'.repeat(32)}`;
const REFUSES_COIN = '0x60006000fd';
const WANTS_60_000_GAS = '0x5a61ea6011600957005b5f5ffd';
const writesSlots = (count: number) =>
  `0x61${count.toString(16).padStart(4, '0')}5b808055600190038060035700`;
const BURNS_ALL_GAS = '0x5f3560e01c6370a0823114600f57fe5b6103e85f5260205ff3';

interface SweepJson {
  readonly assets: readonly { readonly asset: string; readonly merchant: string }[];
  readonly unconfirmed: readonly { readonly asset: string; readonly reason: string }[];
  readonly txHashes: readonly Hex[];
  readonly unsigned: readonly Readonly<Record<'to' | 'data' | 'gas', Hex>>[];
}

let nextNonce = 0;
async function newPayment(destination: string = MERCHANT, asset?: Uint8Array) {
  nextNonce += 1;
  const nonce = new Uint8Array(16).fill(nextNonce);
  const { id, deposit } = await makeEvmPayment({
    ...{ destination, nonce },
    ...(asset === undefined ? {} : { asset }),
  });
  return { text: encodeId(id.fields), deposit: deposit.address };
}

describe.skipIf(!HAS_ANVIL)('zkpay-recover on an EVM chain', () => {
  let chain: Anvil;
  let token: Address;
  let rpc: JsonRpcServer;
  let intercept: (
    call: JsonRpcCall,
  ) => JsonRpcReply | undefined | Promise<JsonRpcReply | undefined>;

  beforeAll(async () => {
    chain = await Anvil.start();
    await chain.deployFactory();
    await chain.installMulticall3();
    token = await chain.deployToken();
  });
  afterAll(() => chain.stop());
  beforeEach(async () => {
    intercept = () => undefined;
    rpc = await startJsonRpcServer(async (call) => (await intercept(call)) ?? forwardTo(chain.url, call));
  });
  afterEach(() => {
    rpc.close();
  });

  let merchants = 0;
  async function newSmartMerchant(code: string): Promise<string> {
    merchants += 1;
    const address = `0x${String(merchants).padStart(40, 'd')}`;
    await chain.request('anvil_setCode', [address, code]);
    return address;
  }

  const countSent = () => rpc.calls.filter(({ method }) => method === 'eth_sendRawTransaction').length;

  async function sweep(id: string, more: readonly string[] = [], person: Person = WITH_KEY) {
    const run = await runCli(['sweep', id, '--rpc', rpc.url, ...KEY, '--yes', '--json', ...more], person);
    return { ...run, json: run.json as SweepJson };
  }

  it('sweeps the coin and a token, and reports what the merchant got', async () => {
    const { text, deposit } = await newPayment(MERCHANT, tokenAsset(token).raw ?? undefined);
    await chain.transact({ to: deposit, value: 1_000n });
    await chain.mint(token, deposit, 100_000_001n);

    const { exitCode, json } = await sweep(text);

    expect(exitCode).toBe(0);
    expect(json).toEqual({
      family: 'eip155',
      network: 'eip155:31337',
      depositAddress: deposit,
      destination: MERCHANT,
      assets: [
        { asset: COIN.caip19, decimals: null, amount: '1000', merchant: '995', fee: '5' },
        {
          asset: tokenAsset(token).caip19.toLowerCase(),
          decimals: null,
          amount: '100000001',
          merchant: '99500000',
          fee: '500001',
        },
      ],
      unconfirmed: [],
      txHashes: [expect.stringMatching(/^0x[0-9a-f]{64}$/)],
    });
    expect(await chain.tokenBalance(token, MERCHANT)).toBe(99_500_000n);
    expect(await chain.coinBalance(deposit)).toBe(0n);
  });

  it('sends nothing when the dry run shows that the merchant refuses the money', async () => {
    const { text, deposit } = await newPayment(await newSmartMerchant(REFUSES_COIN));
    await chain.transact({ to: deposit, value: 1_000n });

    const { exitCode, json } = await sweep(text);

    expect(exitCode).toBe(5);
    expect(json).toMatchObject({
      assets: [],
      unconfirmed: [{ asset: COIN.caip19, reason: 'payout-deferred' }],
      txHashes: [],
    });
    expect(countSent()).toBe(0);
  });

  it('does not report a forward when the merchant refuses it only once it is mined', async () => {
    const merchant = await newSmartMerchant('0x');
    const { text, deposit } = await newPayment(merchant);
    await chain.transact({ to: deposit, value: 1_000n });
    intercept = async ({ method }) => {
      if (method === 'eth_sendRawTransaction') {
        await chain.request('anvil_setCode', [merchant, REFUSES_COIN]);
      }
      return undefined;
    };

    const { exitCode, json } = await sweep(text);

    expect(exitCode).toBe(6);
    expect(json).toMatchObject({
      assets: [],
      unconfirmed: [{ asset: COIN.caip19, reason: 'payout-deferred' }],
      txHashes: [expect.any(String)],
      error: 'Not every asset was forwarded.',
    });
    expect(await chain.coinBalance(deposit)).toBe(1_000n);
  });

  it('sweeps what the merchant takes and names what it refuses', async () => {
    const merchant = await newSmartMerchant(REFUSES_COIN);
    const { text, deposit } = await newPayment(merchant, tokenAsset(token).raw ?? undefined);
    await chain.transact({ to: deposit, value: 1_000n });
    await chain.mint(token, deposit, 1_000n);

    const { exitCode, json } = await sweep(text);

    expect(exitCode).toBe(6);
    expect(json).toMatchObject({
      assets: [{ merchant: '995' }],
      unconfirmed: [{ asset: COIN.caip19, reason: 'payout-deferred' }],
    });
  });

  it.each([
    ['when a sweep that the merchant refuses is all that the estimate covers', WANTS_60_000_GAS, null],
    ['when the sweep reverts with the estimate', writesSlots(60), 800_000],
    ['up to the most that a transaction can have', writesSlots(650), 15_000_000],
  ])('gives a merchant contract the gas it needs, %s', async (_, code, estimate) => {
    const { text, deposit } = await newPayment(await newSmartMerchant(code));
    await chain.transact({ to: deposit, value: 1_000n });
    intercept = ({ method }) =>
      method === 'eth_estimateGas' && estimate !== null
        ? { result: numberToHex(estimate) }
        : undefined;

    expect(await sweep(text)).toMatchObject({ exitCode: 0, json: { assets: [{ merchant: '995' }] } });
    expect(await chain.coinBalance(deposit)).toBe(0n);
  });

  it('sends nothing when the merchant needs more gas than a transaction can have', async () => {
    const { text, deposit } = await newPayment(await newSmartMerchant(writesSlots(800)));
    await chain.transact({ to: deposit, value: 1_000n });

    const { exitCode, json } = await sweep(text);

    expect(exitCode).toBe(5);
    expect(json).toMatchObject({ assets: [], unconfirmed: [{ reason: 'dry-run-failed' }] });
    expect(countSent()).toBe(0);
  });

  it('sweeps a token on its own when others use up the gas of the common transaction', async () => {
    const greedy = ['a1', 'a2', 'a3'].map((end) => `0x${end.padStart(40, '0')}`);
    for (const address of greedy) await chain.request('anvil_setCode', [address, BURNS_ALL_GAS]);
    const { text, deposit } = await newPayment();
    await chain.mint(token, deposit, 1_000n);

    const { exitCode, json } = await sweep(
      text,
      [token, ...greedy].flatMap((asset) => ['--asset', asset]),
    );

    expect(exitCode).toBe(6);
    expect(json).toMatchObject({
      assets: [{ asset: tokenAsset(token).caip19.toLowerCase(), merchant: '995' }],
      unconfirmed: greedy.map(() => ({ reason: 'dry-run-failed' })),
    });
    expect(await chain.tokenBalance(token, deposit)).toBe(0n);
  });

  describe('when the RPC serves another chain', () => {
    let other: Anvil;

    beforeAll(async () => {
      other = await Anvil.start(137);
      await other.deployFactory();
    });
    afterAll(() => other.stop());

    it('signs nothing and says how to sweep money that is there by mistake', async () => {
      const { text, deposit } = await newPayment();
      await other.transact({ to: deposit, value: 1_000n });
      intercept = (call) => forwardTo(other.url, call);

      const { exitCode, json } = await sweep(text);

      expect(exitCode).toBe(3);
      expect(json).toEqual({
        error:
          'The RPC serves eip155:137, not eip155:31337. Nothing was sent.\nIf the money was sent on eip155:137 by mistake, add --network eip155:137.',
        exitCode: 3,
      });
      expect(rpc.calls.map(({ method }) => method)).toEqual(['eth_chainId']);
    });

    it('sweeps it with --network', async () => {
      const { text, deposit } = await newPayment();
      await other.transact({ to: deposit, value: 1_000n });
      intercept = (call) => forwardTo(other.url, call);

      const { exitCode, json } = await sweep(text, ['--network', 'eip155:137']);

      expect(exitCode).toBe(0);
      expect(json).toMatchObject({
        network: 'eip155:137',
        assets: [{ asset: 'eip155:137/slip44:60', merchant: '995' }],
      });
      expect(await other.coinBalance(deposit)).toBe(0n);
    });

    it('does not take an RPC of a third chain for the one that --network names', async () => {
      const { text } = await newPayment();
      const { exitCode, json } = await sweep(text, ['--network', 'eip155:137']);
      expect(exitCode).toBe(3);
      expect(json).toMatchObject({ error: expect.stringContaining('serves eip155:31337, not eip155:137') as string });
    });
  });

  describe('when the transaction does not land at once', () => {
    let payment: Awaited<ReturnType<typeof newPayment>>;

    beforeEach(async () => {
      payment = await newPayment();
      await chain.transact({ to: payment.deposit, value: 1_000n });
    });

    it('names the transaction before it sends it', async () => {
      const said: number[] = [];
      intercept = ({ method }) => {
        if (method === 'eth_sendRawTransaction') said.push(1);
        return undefined;
      };
      const { err, json } = await sweep(payment.text);
      expect(err).toBe(`Sending ${json.txHashes[0] ?? ''}`);
      expect(said).toHaveLength(1);
    });

    it('finds a transaction that landed although the answer was lost', async () => {
      intercept = async (call) => {
        if (call.method !== 'eth_sendRawTransaction') return undefined;
        await forwardTo(chain.url, call);
        return 'connection lost';
      };
      expect(await sweep(payment.text)).toMatchObject({
        exitCode: 0,
        json: { assets: [{ merchant: '995' }] },
      });
      expect(await chain.coinBalance(payment.deposit)).toBe(0n);
    });

    it('sends the same transaction again until a node takes it', async () => {
      let failures = 2;
      intercept = ({ method }) => {
        if (method !== 'eth_sendRawTransaction' || failures === 0) return undefined;
        failures -= 1;
        return { status: 503 };
      };
      expect(await sweep(payment.text)).toMatchObject({ exitCode: 0 });
      const bytes = rpc.calls
        .filter(({ method }) => method === 'eth_sendRawTransaction')
        .map(({ params }) => params[0]);
      expect(bytes).toHaveLength(3);
      expect(new Set(bytes).size).toBe(1);
    });

    it('says that the RPC refused it, and why', async () => {
      const { exitCode, json } = await sweep(payment.text, [], {
        env: { SWEEPER_KEY: EMPTY_WALLET_KEY },
      });
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [],
        unconfirmed: [{ asset: COIN.caip19, reason: 'transaction-refused' }],
        error: expect.stringMatching(/^The RPC refused the transaction 0x\w+: .*insufficient funds/i) as string,
      });
      expect(await chain.coinBalance(payment.deposit)).toBe(1_000n);
    });

    it('names a transaction whose outcome it does not know', async () => {
      await chain.request('evm_setAutomine', [false]);
      try {
        const { exitCode, json } = await sweep(payment.text);
        expect(exitCode).toBe(6);
        expect(json).toMatchObject({
          assets: [],
          unconfirmed: [{ asset: COIN.caip19, reason: 'transaction-unknown' }],
          txHashes: [expect.stringMatching(/^0x[0-9a-f]{64}$/)],
        });
      } finally {
        await chain.request('evm_mine');
        await chain.request('evm_setAutomine', [true]);
      }
    });

    it('notices that another transaction of the wallet took its place', async () => {
      intercept = async ({ method }) => {
        if (method !== 'eth_sendRawTransaction') return undefined;
        await chain.transact({ from: FUNDED_WALLET.address, to: MERCHANT, value: 1n });
        return undefined;
      };
      const { exitCode, json } = await sweep(payment.text);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [],
        unconfirmed: [{ reason: 'transaction-failed' }],
        txHashes: [expect.any(String)],
        error: expect.stringContaining('another transaction of the same wallet took its place') as string,
      });
      expect(await chain.coinBalance(payment.deposit)).toBe(1_000n);
    });

    it('says that nothing was sent when it cannot be prepared', async () => {
      intercept = ({ method }) => (method === 'eth_getTransactionCount' ? { status: 503 } : undefined);
      const { exitCode, json } = await sweep(payment.text);
      expect(exitCode).toBe(7);
      expect(json).toMatchObject({
        assets: [],
        unconfirmed: [{ asset: COIN.caip19, reason: 'not-sent' }],
        txHashes: [],
        error: expect.stringMatching(/could not be prepared: [^]*\nNothing was sent\.$/) as string,
      });
    });

    it('says that it reverted', async () => {
      const { factory } = schemeConstants();
      const code = await chain.request<Hex>('eth_getCode', [factory, 'latest']);
      intercept = async ({ method }) => {
        if (method === 'eth_sendRawTransaction') {
          await chain.request('anvil_setCode', [factory, REFUSES_COIN]);
        }
        return undefined;
      };
      const { exitCode, json } = await sweep(payment.text);
      await chain.request('anvil_setCode', [factory, code]);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        unconfirmed: [{ reason: 'transaction-failed' }],
        error: expect.stringContaining('failed: it reverted') as string,
      });
    });
  });

  describe('assets', () => {
    it('leaves out one whose balance cannot be read, and says so', async () => {
      const { text, deposit } = await newPayment(MERCHANT, tokenAsset(MERCHANT).raw ?? undefined);
      await chain.transact({ to: deposit, value: 1_000n });
      const { exitCode, json } = await sweep(text);
      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [{ asset: COIN.caip19 }],
        unconfirmed: [{ asset: tokenAsset(MERCHANT).caip19.toLowerCase(), reason: 'balance-unreadable' }],
      });
    });

    it('says that nothing is known when no balance can be read', async () => {
      const { text } = await newPayment();
      const { exitCode, json } = await sweep(text, ['--asset', MERCHANT]);
      expect(exitCode).toBe(7);
      expect(json).toMatchObject({ details: { unconfirmed: [{ reason: 'balance-unreadable' }] } });
    });

    it('sweeps only those that --asset names', async () => {
      const { text, deposit } = await newPayment();
      await chain.transact({ to: deposit, value: 1_000n });
      await chain.mint(token, deposit, 1_000n);
      const { json } = await sweep(text, ['--asset', token, '--asset', token.toLowerCase()]);
      expect(json.assets).toHaveLength(1);
      expect(await chain.tokenBalance(token, deposit)).toBe(0n);
      expect(await chain.coinBalance(deposit)).toBe(1_000n);
    });

    it.each([
      ['an empty deposit', 0n],
      ['a deposit with a single unit, which the fee would take', 1n],
    ])('has nothing to sweep in %s', async (_, value) => {
      const { text, deposit } = await newPayment();
      await chain.transact({ to: deposit, value });
      expect(await sweep(text)).toMatchObject({
        exitCode: 4,
        json: { error: 'Nothing to sweep: no asset holds more than one unit' },
      });
    });
  });

  const print = (id: string, more: readonly string[] = []) =>
    runCli(['sweep', id, '--rpc', rpc.url, '--print-unsigned', '--json', ...more]);

  async function readUnsigned(id: string) {
    const [unsigned] = ((await print(id)).json as SweepJson).unsigned;
    if (unsigned === undefined) throw new Error('No transaction was printed');
    return unsigned;
  }

  describe('--print-unsigned', () => {
    it('prints a transaction that any wallet can send', async () => {
      const { text, deposit } = await newPayment();
      await chain.transact({ to: deposit, value: 1_000n });

      const { exitCode, json } = await print(text);
      const [unsigned] = (json as SweepJson).unsigned;
      if (unsigned === undefined) throw new Error('No transaction was printed');
      const { to, data, gas } = unsigned;
      await chain.request('eth_sendTransactionSync', [
        { from: FUNDED_WALLET.address, to, data, gas: `0x${BigInt(gas).toString(16)}` },
      ]);

      expect(exitCode).toBe(0);
      expect(json).toMatchObject({ remaining: 0, txHashes: [] });
      expect(unsigned).not.toHaveProperty('from');
      expect(await chain.coinBalance(deposit)).toBe(0n);
    });

    it('prints nothing when somebody else forwards the money before the dry run', async () => {
      const { text, deposit } = await newPayment();
      await chain.transact({ to: deposit, value: 1_000n });
      const { to, data } = await readUnsigned(text);
      intercept = async ({ method, params }) => {
        const isDryRun = method === 'eth_call' && JSON.stringify(params).includes(data.slice(2));
        if (isDryRun) await chain.transact({ to, data });
        return undefined;
      };

      const { exitCode, json } = await print(text);

      expect(exitCode).toBe(0);
      expect(json).toMatchObject({ assets: [], unconfirmed: [], unsigned: [], remaining: 0 });
    });

    it('says so when the printed transaction leaves an asset behind', async () => {
      const { text, deposit } = await newPayment();
      await chain.transact({ to: deposit, value: 1_000n });

      const { exitCode, json } = await print(text, ['--asset', COIN.caip19, '--asset', MERCHANT]);

      expect(exitCode).toBe(6);
      expect(json).toMatchObject({
        assets: [{ asset: COIN.caip19 }],
        unconfirmed: [{ reason: 'balance-unreadable' }],
        unsigned: [{ to: schemeConstants().factory }],
      });
    });

    it('names the wallet that --sender gives', async () => {
      const { text, deposit } = await newPayment();
      await chain.transact({ to: deposit, value: 1_000n });
      const { json } = await print(text, ['--sender', FUNDED_WALLET.address]);
      expect(json).toMatchObject({ unsigned: [{ from: FUNDED_WALLET.address }] });
      expect(countSent()).toBe(0);
    });
  });

  describe('the question before signing', () => {
    let payment: Awaited<ReturnType<typeof newPayment>>;
    const ask = (answer: NonNullable<Person['answer']>) =>
      runCli(['sweep', payment.text, '--rpc', rpc.url, ...KEY], { ...WITH_KEY, answer });

    beforeEach(async () => {
      payment = await newPayment();
      await chain.transact({ to: payment.deposit, value: 1_000n });
    });

    it('comes after the amounts, and sends when the person confirms', async () => {
      const { exitCode, err, out, questions } = await ask(' Sweep\n');
      expect(questions).toEqual(['Type "sweep" to sign and send: ']);
      expect(err).toContain(`  ${COIN.caip19}: total=1000 merchant=995 fee=5`);
      expect(out).toMatch(/^Transaction: 0x[0-9a-f]{64}$/m);
      expect(exitCode).toBe(0);
    });

    it('sends nothing when somebody else forwards the money before the answer', async () => {
      const { to, data } = await readUnsigned(payment.text);
      const { exitCode, out } = await ask(async () => {
        await chain.transact({ to, data });
        return 'sweep';
      });
      expect(exitCode).toBe(0);
      expect(out).toContain('Nothing is left to forward.');
      expect(countSent()).toBe(0);
    });

    it('sends nothing for any other answer', async () => {
      const { exitCode, out } = await ask('yes');
      expect(exitCode).toBe(0);
      expect(out).toBe('Stopped. Nothing was sent.');
      expect(countSent()).toBe(0);
    });
  });
});

describe.skipIf(!HAS_ANVIL)('zkpay-recover on an EVM chain without the contracts', () => {
  let chain: Anvil;
  let snapshotId: Hex;
  const { factory, implementation, nickProxy } = schemeConstants();

  beforeAll(async () => {
    chain = await Anvil.start();
    snapshotId = await chain.request<Hex>('evm_snapshot');
  });
  beforeEach(async () => {
    await chain.request('evm_revert', [snapshotId]);
    snapshotId = await chain.request<Hex>('evm_snapshot');
  });
  afterAll(() => chain.stop());

  async function run(command: string) {
    const { text } = await newPayment();
    return await runCli([command, text, '--rpc', chain.url, ...KEY, '--json', ...(command === 'sweep' ? ['--yes'] : [])], WITH_KEY);
  }

  it('says how to deploy them', async () => {
    const { exitCode, json } = await run('sweep');
    expect(exitCode).toBe(3);
    expect(json).toMatchObject({
      error: `The zkpay factory ${factory} is not on this chain yet. Deploy it first:\n  zkpay-recover deploy-anchors <id> --rpc <url> --key <source>`,
    });
  });

  it('deploys them once', async () => {
    const addresses = { family: 'eip155', factory, implementation };
    expect(await run('deploy-anchors')).toMatchObject({
      exitCode: 0,
      json: { ...addresses, alreadyDeployed: false, txHashes: [expect.any(String)] },
    });
    expect(await run('deploy-anchors')).toMatchObject({
      exitCode: 0,
      json: { ...addresses, alreadyDeployed: true, txHashes: [] },
    });
  });

  it('cannot deploy them without the deployer that gives them their address', async () => {
    await chain.request('anvil_setCode', [nickProxy, '0x']);
    const { exitCode, json } = await run('deploy-anchors');
    expect(exitCode).toBe(3);
    expect(json).toMatchObject({ error: expect.stringContaining(nickProxy) as string });
  });
});
