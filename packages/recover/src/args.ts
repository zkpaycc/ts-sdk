import { parseArgs } from 'node:util';
import { usageError } from './errors.js';
import { parseKeySource, type KeySource } from './keys.js';
import { parseRpcUrl } from './rpc.js';

const OPTIONS = {
  asset: { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h' },
  'history-rpc': { type: 'string' },
  json: { type: 'boolean' },
  key: { type: 'string' },
  network: { type: 'string' },
  'print-unsigned': { type: 'boolean' },
  rpc: { type: 'string' },
  sender: { type: 'string' },
  'token-account': { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
} as const;

type OptionName = keyof typeof OPTIONS;

const COMMAND_OPTIONS = {
  show: [],
  address: ['rpc', 'history-rpc'],
  balances: ['rpc', 'history-rpc', 'asset', 'network'],
  'deploy-anchors': ['rpc', 'key', 'network'],
  sweep: [
    ...(['rpc', 'history-rpc', 'asset', 'network', 'key', 'yes'] as const),
    ...(['print-unsigned', 'sender', 'token-account'] as const),
  ],
} as const satisfies Readonly<Record<string, readonly OptionName[]>>;

const COMMON_OPTIONS: readonly string[] = ['help', 'json'];

export type CommandName = keyof typeof COMMAND_OPTIONS;

export interface CommandArgs {
  readonly command: CommandName;
  readonly id: string;
  readonly rpc: string | undefined;
  readonly historyRpc: string | undefined;
  readonly key: KeySource | undefined;
  readonly sender: string | undefined;
  readonly assets: readonly string[];
  readonly network: string | undefined;
  readonly tokenAccount: string | undefined;
  readonly yes: boolean;
  readonly printUnsigned: boolean;
}

/** `node:util` repeats values in its own messages, so this finds the same mistakes first. */
function checkOptions(args: string[]): readonly string[] {
  const { tokens } = parseArgs({
    args,
    options: OPTIONS,
    strict: false,
    allowPositionals: true,
    tokens: true,
  });
  const given = tokens.filter((token) => token.kind === 'option');
  for (const { name, value, inlineValue } of given) {
    if (!Object.hasOwn(OPTIONS, name)) {
      throw usageError(/^[a-z][a-z-]*$/.test(name) ? `Unknown option --${name}` : 'Unknown option');
    }
    if (OPTIONS[name as OptionName].type === 'boolean') {
      if (value !== undefined) throw usageError(`Option --${name} takes no value`);
    } else if (value === undefined || value === '' || (!inlineValue && value.startsWith('-'))) {
      throw usageError(`Option --${name} needs a value`);
    }
  }
  return given.map(({ name }) => name);
}

function parseCommand(command: string): CommandName {
  if (Object.hasOwn(COMMAND_OPTIONS, command)) return command as CommandName;
  throw usageError(`Unknown command. Use one of: ${Object.keys(COMMAND_OPTIONS).join(', ')}`);
}

function requireOptionsOf(command: CommandName, given: readonly string[]): void {
  const known: readonly string[] = [...COMMAND_OPTIONS[command], ...COMMON_OPTIONS];
  const other = given.find((name) => !known.includes(name));
  if (other !== undefined) throw usageError(`${command} has no option --${other}`);
}

/** `'help'` when the person asked for the usage, and `undefined` without any command. */
export function parseCommandLine(argv: readonly string[]): CommandArgs | 'help' | undefined {
  const args = [...argv];
  const given = checkOptions(args);
  const { values, positionals } = parseArgs({ args, options: OPTIONS, allowPositionals: true });
  if (values.help === true) return 'help';
  const [commandText, id, ...others] = positionals;
  if (commandText === undefined) return undefined;

  const command = parseCommand(commandText);
  requireOptionsOf(command, given);
  if (id === undefined || id.trim() === '') throw usageError(`${command} needs a payment id`);
  if (others.length > 0) throw usageError(`${command} takes one payment id and nothing after it`);
  const { rpc, key } = values;
  const historyRpc = values['history-rpc'];
  return {
    command,
    id,
    rpc: rpc === undefined ? undefined : parseRpcUrl('rpc', rpc),
    historyRpc: historyRpc === undefined ? undefined : parseRpcUrl('history-rpc', historyRpc),
    key: key === undefined ? undefined : parseKeySource(key),
    sender: values.sender,
    assets: values.asset ?? [],
    network: values.network,
    tokenAccount: values['token-account'],
    yes: values.yes === true,
    printUnsigned: values['print-unsigned'] === true,
  };
}
