import type { AssetRef } from '@zkpay/core';
import type { CommandArgs } from '../args.js';
import { familyOf } from '../families/index.js';
import type { Io } from '../io.js';
import { readSecret } from '../keys.js';
import type { Report } from '../output.js';
import { decodePayment, openPayment } from '../payment.js';
import { toFailure, toPlanFailure } from '../sweep/failure.js';
import { findMoney, readMoney, type Money } from '../sweep/money.js';
import { createPlanner } from '../sweep/plan.js';
import { createSweepReporter, describeUnsignedSweeps } from '../sweep/report.js';
import { combineResults } from '../sweep/result.js';
import { sendSweeps } from '../sweep/send.js';
import { chooseWallet } from '../sweep/wallet.js';

const CONFIRMATION = 'sweep';
/** A node can list a coin for a moment after somebody swept it. */
const LIST_DELAY_MS = 1_000;

async function isConfirmed(preview: Report, { ask, stderr }: Io): Promise<boolean> {
  stderr(preview.lines.join('\n'));
  const answer = await ask?.(`Type "${CONFIRMATION}" to sign and send: `);
  return answer?.trim().toLowerCase() === CONFIRMATION;
}

export async function sweep(args: CommandArgs, io: Io): Promise<Report> {
  const wallet = chooseWallet(args, familyOf(decodePayment(args.id)), io);
  const payment = await openPayment(args);
  const sweeper = await payment.connection.openSweeper(payment);
  const money = await findMoney(payment, args);
  const signer = 'key' in wallet ? await sweeper.parseKey(await readSecret(wallet.key, io)) : wallet;
  const sender = 'address' in signer ? signer.address : signer.sender;
  const readAgain = async (assets: readonly AssetRef[]): Promise<Money> => {
    io.stderr('Somebody else forwards this payment too. Checking what is left.');
    await io.clock.sleep(LIST_DELAY_MS);
    return await readMoney(payment, args, assets);
  };
  const planner = createPlanner(sweeper, sender, readAgain);
  const plan = await planner.plan(money);
  const { steps, leftOut } = plan;

  const report = createSweepReporter(payment, args);
  const expected = combineResults([
    ...steps.map((step) => step.expected),
    { swept: [], open: leftOut },
  ]);
  const failure = toPlanFailure(expected);
  if (!('address' in signer)) {
    const unsigned = await sweeper.exportUnsigned(steps.map((step) => step.sweep));
    const remaining = steps.length - unsigned.length;
    return report(expected, { ...describeUnsignedSweeps(unsigned, remaining), failure });
  }
  if (steps.length === 0) return report(expected, { failure });
  if (!args.yes && !(await isConfirmed(report(expected), io))) {
    const { data } = report(expected, { data: { aborted: true } });
    return { data, lines: ['Stopped. Nothing was sent.'] };
  }
  const sent = await sendSweeps(plan, signer, io, planner.planAgain);
  const { result, txHashes } = sent;
  return report(result, {
    data: { txHashes },
    lines: txHashes.map((hash) => `Transaction: ${hash}`),
    failure: toFailure(sent),
  });
}
