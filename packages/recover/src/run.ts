import { parseCommandLine, type CommandArgs, type CommandName } from './args.js';
import { address } from './commands/address.js';
import { balances } from './commands/balances.js';
import { deployAnchors } from './commands/deploy-anchors.js';
import { show } from './commands/show.js';
import { sweep } from './commands/sweep.js';
import { EXIT_CODES, toCliError, type ExitCode } from './errors.js';
import type { Io } from './io.js';
import { printError, printReport, type Report } from './output.js';
import { USAGE } from './usage.js';

const COMMANDS: Readonly<Record<CommandName, (args: CommandArgs, io: Io) => Promise<Report>>> = {
  show,
  address,
  balances,
  'deploy-anchors': deployAnchors,
  sweep,
};

/** Runs one command. It never calls a zkpay server, only the RPC that the person names. */
export async function runRecoverCli(argv: readonly string[], io: Io): Promise<ExitCode> {
  const json = argv.includes('--json');
  try {
    const args = parseCommandLine(argv);
    if (args === 'help' || args === undefined) {
      io.stdout(USAGE);
      return args === undefined ? EXIT_CODES.usage : EXIT_CODES.done;
    }
    return printReport(await COMMANDS[args.command](args, io), json, io);
  } catch (err: unknown) {
    return printError(toCliError(err), json, io);
  }
}
