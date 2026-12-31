import type { CommandArgs } from '../args.js';
import { EXIT_CODES } from '../errors.js';
import { familyOf } from '../families/index.js';
import type { Io } from '../io.js';
import { readSecret } from '../keys.js';
import type { Report } from '../output.js';
import { decodePayment, openPayment } from '../payment.js';
import { findMoney, readMoney } from '../sweep/money.js';
import { createPlanner } from '../sweep/plan.js';
import { createSweepReporter, describeUnsignedSweeps } from '../sweep/report.js';
import { combineResults, type SweepResult } from '../sweep/result.js';
import { sendSweeps, type SentSweep } from '../sweep/send.js';
import { chooseWallet } from '../sweep/wallet.js';

const CONFIRMATION = 'sweep';

async function isConfirmed(preview: Report, { ask, stderr }: Io): Promise<boolean> {
  stderr(preview.lines.join('\n'));
  const answer = await ask?.(`Type "${CONFIRMATION}" to sign and send: `);
  return answer?.trim().toLowerCase() === CONFIRMATION;
}

function findFailure({ problem, txHashes }: SentSweep, { open }: SweepResult): Report['failure'] {
  if (problem !== undefined && txHashes.length === 0) {
    return { exitCode: EXIT_CODES.unreadable, message: `${problem}\nNothing was sent.` };
  }
  if (problem === undefined && open.length === 0) return undefined;
  return { exitCode: EXIT_CODES.notConfirmed, message: problem ?? 'Not every asset was forwarded.' };
}

export async function sweep(args: CommandArgs, io: Io): Promise<Report> {
  const wallet = chooseWallet(args, familyOf(decodePayment(args.id)), io);
  const payment = await openPayment(args);
  const sweeper = await payment.connection.openSweeper(payment);
  const { holdings, unread } = await findMoney(payment, args);
  const signer = 'key' in wallet ? await sweeper.parseKey(await readSecret(wallet.key, io)) : wallet;
  const sender = 'address' in signer ? signer.address : signer.sender;
  const planner = createPlanner(sweeper, sender, (assets) => readMoney(payment, assets));
  const { steps, leftOut } = await planner.plan(holdings);

  const report = createSweepReporter(payment, args);
  const notTried: SweepResult = { swept: [], open: [...leftOut, ...unread] };
  const expected = combineResults([...steps.map((step) => step.expected), notTried]);
  if (steps.length === 0) {
    const message = 'Nothing was sent, because the dry run shows that nothing would be forwarded.';
    return report(expected, { failure: { exitCode: EXIT_CODES.wouldMoveNothing, message } });
  }
  if (!('address' in signer)) {
    const unsigned = await sweeper.exportUnsigned(steps.map((step) => step.sweep));
    return report(expected, describeUnsignedSweeps(unsigned, steps.length - unsigned.length));
  }
  if (!args.yes && !(await isConfirmed(report(expected), io))) {
    const { data } = report(expected, { data: { aborted: true } });
    return { data, lines: ['Stopped. Nothing was sent.'] };
  }
  const sent = await sendSweeps(steps, signer, io, planner.planAgain);
  const result = combineResults([sent.result, notTried]);
  return report(result, {
    data: { txHashes: sent.txHashes },
    lines: sent.txHashes.map((hash) => `Transaction: ${hash}`),
    failure: findFailure(sent, result),
  });
}
