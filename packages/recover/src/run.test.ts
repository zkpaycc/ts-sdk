import { readFile, readdir } from 'node:fs/promises';
import { encodeId } from '@zkpay/core';
import { schemeConstants } from '@zkpay/chains/evm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEvmId, makeEvmPayment } from '../../chains/test/evm/payment.js';
import { startJsonRpcServer, type JsonRpcServer } from '../../chains/test/json-rpc-server.js';
import { makeSolanaId } from '../../chains/test/solana/payment.js';
import { makeSuiId } from '../../chains/test/sui/payment.js';
import { runCli } from '../test/io.js';

const EVM_ID = encodeId(makeEvmId({ chainId: 84_532n }).fields);
const SOLANA_ID = encodeId(makeSolanaId().fields);
const SUI_ID = encodeId(makeSuiId().fields);
const RPC = ['--rpc', 'http://127.0.0.1:9'];
const COMMANDS = ['show', 'address', 'balances', 'deploy-anchors', 'sweep'];

describe('zkpay-recover', () => {
  it('prints every command when it is asked for help', async () => {
    const { exitCode, out } = await runCli(['--help']);
    expect(exitCode).toBe(0);
    for (const command of COMMANDS) expect(out).toContain(`zkpay-recover ${command} <id>`);
  });

  it('prints the same and fails when it is called without a command', async () => {
    const { exitCode, out } = await runCli([]);
    expect(exitCode).toBe(1);
    expect(out).toBe((await runCli(['--help'])).out);
  });

  it('prints an error as text on stderr, or as JSON on stdout', async () => {
    const text = await runCli(['balances', EVM_ID]);
    const asJson = await runCli(['balances', EVM_ID, '--json']);
    expect(text).toMatchObject({ exitCode: 1, out: '' });
    expect(text.err).toMatch(/^Pass --rpc with an RPC URL of eip155:84532\.\n/);
    expect(asJson).toMatchObject({ exitCode: 1, err: '', json: { error: text.err, exitCode: 1 } });
  });

  it('says that nothing was sent when the RPC does not answer', async () => {
    const { exitCode, err } = await runCli(['balances', EVM_ID, ...RPC]);
    expect(exitCode).toBe(7);
    expect(err).toMatch(/127\.0\.0\.1:9.*\nNothing was sent\.$/s);
  });

  it('names no server of zkpay in its sources', async () => {
    const files = await readdir(import.meta.dirname, { recursive: true, withFileTypes: true });
    const sources = files.filter((file) => file.isFile() && !file.name.endsWith('.test.ts'));
    const texts = await Promise.all(
      sources.map((file) => readFile(`${file.parentPath}/${file.name}`, 'utf8')),
    );
    expect(texts.length).toBeGreaterThan(20);
    for (const text of texts) expect(text).not.toMatch(/https?:\/\/[^/\s]*zkpay/i);
  });
});

describe('options of one family', () => {
  it.each([
    ['--network', SOLANA_ID, ['--network', 'base'], '--network works only for payments on EVM'],
    ['--history-rpc', EVM_ID, ['--history-rpc', 'http://127.0.0.1:9/graphql'], 'payments on Sui'],
    ['--token-account', SUI_ID, ['--token-account', 'x'], 'payments on Solana'],
  ])('%s is refused for another one', async (_name, id, option, problem) => {
    const { exitCode, err } = await runCli(['sweep', id, ...RPC, '--key', 'env:KEY', '--yes', ...option]);
    expect(exitCode).toBe(1);
    expect(err).toContain(problem);
  });
});

describe('the wallet of a sweep', () => {
  it.each([
    ['nothing says who signs', [], 'Pass --key'],
    ['two options say who signs', ['--key', 'env:KEY', '--print-unsigned'], 'either --key or --print-unsigned'],
    ['--sender comes with a key', ['--key', 'env:KEY', '--sender', '0x1'], '--sender works only with'],
    ['the sender is not an address', ['--print-unsigned', '--sender', '0x1'], '--sender is not an address'],
    ['nobody can confirm', ['--key', 'env:KEY'], 'There is no terminal to confirm in'],
  ])('is refused when %s', async (_name, options, problem) => {
    const { exitCode, err } = await runCli(['sweep', EVM_ID, ...RPC, ...options]);
    expect(exitCode).toBe(1);
    expect(err).toContain(problem);
  });
});

describe('zkpay-recover address', () => {
  it('needs no RPC on EVM', async () => {
    const { deposit } = await makeEvmPayment({ chainId: 84_532n });
    const { exitCode, json } = await runCli(['address', EVM_ID, '--json']);
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      scheme: 'eip155/1',
      network: 'eip155:84532',
      anchor: schemeConstants().factory,
      anchorSource: 'offline',
      depositAddress: deposit.address,
    });
  });

  it.each([SOLANA_ID, SUI_ID])('needs an RPC on the other families', async (id) => {
    const { exitCode, err } = await runCli(['address', id]);
    expect(exitCode).toBe(1);
    expect(err).toMatch(/^Pass --rpc with an RPC URL of /);
  });

  it('never shows an address for a contract that is not the zkpay one', async () => {
    const anchor = schemeConstants().factoryBytes.with(19, 0);
    const { exitCode, out, err } = await runCli(['address', encodeId(makeEvmId({ anchor }).fields)]);
    expect(exitCode).toBe(3);
    expect(out).toBe('');
    expect(err).toContain('(anchor-mismatch)');
  });

  it.each([
    ['family', { ...makeEvmId({}).fields, family: 0x01_00 }],
    ['contract version', { ...makeEvmId({}).fields, scheme: 9 }],
  ])('says that this version does not know the %s', async (_name, fields) => {
    const { exitCode, err } = await runCli(['address', encodeId(fields)]);
    expect(exitCode).toBe(3);
    expect(err).toContain('This version cannot handle the payment');
  });
});

describe('zkpay-recover balances', () => {
  let rpc: JsonRpcServer;

  beforeEach(async () => {
    rpc = await startJsonRpcServer(({ method, params }) => {
      if (method === 'eth_chainId') return { result: '0x14a34' };
      if (method === 'eth_getBalance') return { result: '0x64' };
      const [{ to }] = params as readonly [{ readonly to: string }];
      return to.startsWith('0x11') ? { result: '0x' } : { result: `0x${'07'.padStart(64, '0')}` };
    });
  });
  afterEach(() => {
    rpc.close();
  });

  const balances = (more: readonly string[] = []) =>
    runCli(['balances', EVM_ID, '--rpc', rpc.url, '--json', ...more]);

  it('shows every listed asset with its decimals', async () => {
    const { exitCode, json } = await balances();
    expect(exitCode).toBe(0);
    expect(json).toMatchObject({
      network: 'eip155:84532',
      balances: [
        { asset: 'eip155:84532/slip44:60', decimals: 18, amount: '100' },
        { asset: expect.stringContaining('/erc20:') as string, decimals: 6, amount: '7' },
      ],
      unread: [],
    });
  });

  it('shows the others when one cannot be read, and fails', async () => {
    const broken = `0x${'11'.repeat(20)}`;
    const { exitCode, json } = await balances(['--asset', 'eth', '--asset', broken]);
    expect(exitCode).toBe(7);
    expect(json).toMatchObject({
      balances: [{ amount: '100' }],
      unread: [{ asset: `eip155:84532/erc20:${broken}`, problem: expect.any(String) as string }],
      error: 'Not every balance could be read.',
    });
  });
});
