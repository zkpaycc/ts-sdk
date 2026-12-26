import { describe, expect, it } from 'vitest';
import { parseCommandLine } from './args.js';
import type { CliError } from './errors.js';

const ID = 'zkpay1abc';
const RPC = 'https://rpc.example.test';

function messageFor(argv: readonly string[]): string {
  try {
    parseCommandLine(argv);
  } catch (err: unknown) {
    const { exitCode, message } = err as CliError;
    expect(exitCode).toBe(1);
    return message;
  }
  throw new Error('The arguments were accepted');
}

describe('parseCommandLine', () => {
  it('reads every option of a sweep', () => {
    expect(
      parseCommandLine([
        ...['sweep', ID, '--rpc', RPC, '--history-rpc', `${RPC}/graphql`, '--key', 'env:KEY'],
        ...['--asset', 'USDC', '--asset=SOL', '--network', 'base', '--sender', '0x11'],
        ...['--token-account', 'account', '-y', '--print-unsigned', '--json'],
      ]),
    ).toEqual({
      command: 'sweep',
      id: ID,
      rpc: RPC,
      historyRpc: `${RPC}/graphql`,
      key: { kind: 'env', name: 'KEY' },
      sender: '0x11',
      assets: ['USDC', 'SOL'],
      network: 'base',
      tokenAccount: 'account',
      yes: true,
      printUnsigned: true,
    });
  });

  it('leaves out what was not given', () => {
    expect(parseCommandLine(['show', ID])).toMatchObject({
      rpc: undefined,
      key: undefined,
      assets: [],
      yes: false,
      printUnsigned: false,
    });
  });

  it.each([[['--help']], [['sweep', '-h']]])('takes %j as a question for the usage', (argv) => {
    expect(parseCommandLine(argv)).toBe('help');
  });

  it('has nothing to say without a command', () => {
    expect(parseCommandLine([])).toBeUndefined();
  });

  it.each<[string, readonly string[], string]>([
    ['an unknown command', ['pay', ID], 'Unknown command. Use one of: show, address, balances'],
    ['no id', ['show'], 'show needs a payment id'],
    ['an empty id', ['show', ' '], 'show needs a payment id'],
    ['a second id', ['show', ID, ID], 'show takes one payment id and nothing after it'],
    ['an unknown option', ['show', ID, '--asse', 'USDC'], 'Unknown option --asse'],
    ['an unknown short option', ['show', ID, '-x'], 'Unknown option --x'],
    ['an option of another command', ['balances', ID, '--key', 'prompt'], 'balances has no option --key'],
    ['an option without a value', ['balances', ID, '--rpc'], 'Option --rpc needs a value'],
    ['an empty value', ['balances', ID, '--rpc='], 'Option --rpc needs a value'],
    ['an option as a value', ['sweep', ID, '--asset', '--yes'], 'Option --asset needs a value'],
    ['a value for a switch', ['sweep', ID, '--yes=no'], 'Option --yes takes no value'],
  ])('refuses %s', (_name, argv, message) => {
    expect(messageFor(argv)).toContain(message);
  });

  it.each([
    [['sweep', ID, '--0xSECRET', 'x']],
    [['sweep', ID, '--key', '0xSECRET']],
    [['sweep', ID, '--rpc', 'https://user:SECRET@rpc.example.test']],
    [['sweep', ID, '--yes=SECRET']],
    [['sweep', ID, 'SECRET']],
    [['SECRET']],
  ])('does not repeat what it refuses in %j', (argv) => {
    expect(messageFor(argv)).not.toContain('SECRET');
  });
});
